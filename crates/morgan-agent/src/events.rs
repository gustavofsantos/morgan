//! Run events as the UI receives them, and the in-process hub that fans them out.
//!
//! The run loop persists each complete item before it emits it. A UI that joins a session mid-run
//! therefore gets a snapshot (the stored transcript plus the text still streaming) and then the
//! live events, with no gap and no repeat; see [`RunHub::join`].

use std::{
    collections::HashMap,
    sync::{Arc, Mutex, MutexGuard},
};

use morgan_core::{Store, sessions::SessionState};
use serde::{Deserialize, Serialize};
use tokio::sync::mpsc::{UnboundedReceiver, UnboundedSender, unbounded_channel};

use crate::{
    agent::{
        AgentEvent, AssistantItem, Item, Prompt, ProviderErrorKind, RunError, RunState,
        SessionUsage, Usage,
    },
    session::{load_transcript, load_usage},
};

/// Why a run ended in error, so the UI can offer the way out: what the provider said, or one of
/// the run's own reasons. Serialized as one snake_case string either way.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum ErrorKind {
    Provider(ProviderErrorKind),
    Run(RunErrorKind),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RunErrorKind {
    /// The run reached its request or token budget; continuing goes on from where it paused.
    Budget,
}

impl ErrorKind {
    fn of(error: &RunError) -> Option<Self> {
        match error {
            RunError::Provider(provider) | RunError::Compaction(provider) => {
                Some(Self::Provider(provider.kind))
            }
            RunError::TurnLimit(_) | RunError::TokenLimit(_) => {
                Some(Self::Run(RunErrorKind::Budget))
            }
            _ => None,
        }
    }
}

/// Text of an item that has started streaming and has not completed.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct PartialText {
    pub item_id: String,
    pub text: String,
}

/// One message on a session's event stream. The first message a subscriber gets is a `snapshot`.
#[derive(Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum SessionEvent {
    Snapshot {
        state: SessionState,
        items: Vec<Item>,
        partial: Vec<PartialText>,
        /// Follow-ups waiting behind the active run, oldest first.
        queued: Vec<Prompt>,
        /// The session's token totals so far.
        usage: SessionUsage,
    },
    State {
        state: SessionState,
    },
    TextDelta {
        item_id: String,
        text: String,
    },
    ItemCompleted {
        index: usize,
        item: Item,
    },
    ToolStarted {
        call_id: String,
    },
    ToolFinished {
        call_id: String,
        succeeded: bool,
    },
    Usage {
        usage: Usage,
    },
    SessionUsage {
        usage: SessionUsage,
    },
    Retrying {
        attempt: u32,
        attempts: u32,
        delay_ms: u64,
    },
    Compacting,
    FollowUpQueued {
        prompt: Prompt,
    },
    FollowUpStarted,
    FollowUpCancelled {
        prompt: Prompt,
    },
    Error {
        message: String,
        kind: Option<ErrorKind>,
    },
}

impl From<RunState> for SessionState {
    fn from(state: RunState) -> Self {
        match state {
            RunState::Running => Self::Running,
            RunState::Completed => Self::Completed,
            RunState::Failed => Self::Failed,
            RunState::Stopped => Self::Stopped,
            RunState::Paused => Self::Paused,
        }
    }
}

impl From<AgentEvent> for SessionEvent {
    fn from(event: AgentEvent) -> Self {
        match event {
            AgentEvent::State(state) => Self::State {
                state: state.into(),
            },
            AgentEvent::TextDelta { item_id, text } => Self::TextDelta { item_id, text },
            // The loop emits visible items only (see `AgentEvent::ItemCompleted`).
            AgentEvent::ItemCompleted { index, item } => Self::ItemCompleted { index, item },
            AgentEvent::ToolStarted { call_id } => Self::ToolStarted { call_id },
            AgentEvent::ToolFinished { call_id, succeeded } => {
                Self::ToolFinished { call_id, succeeded }
            }
            AgentEvent::Usage(usage) => Self::Usage { usage },
            AgentEvent::SessionUsage(usage) => Self::SessionUsage { usage },
            AgentEvent::Retrying {
                attempt,
                attempts,
                delay_ms,
            } => Self::Retrying {
                attempt,
                attempts,
                delay_ms,
            },
            AgentEvent::FollowUpQueued { prompt } => Self::FollowUpQueued { prompt },
            AgentEvent::FollowUpStarted => Self::FollowUpStarted,
            AgentEvent::Compacting => Self::Compacting,
            AgentEvent::FollowUpCancelled { prompt } => Self::FollowUpCancelled { prompt },
            AgentEvent::Error(error) => Self::Error {
                kind: ErrorKind::of(&error),
                message: error.to_string(),
            },
        }
    }
}

#[derive(Default)]
struct Live {
    partial: Vec<PartialText>,
    queued: Vec<Prompt>,
    /// The totals the running session last reported; newer than the store until its run ends.
    usage: Option<SessionUsage>,
    subscribers: Vec<UnboundedSender<SessionEvent>>,
}

/// Fans each session's run events out to its subscribers, in order and without loss.
#[derive(Default)]
pub struct RunHub {
    sessions: Mutex<HashMap<String, Live>>,
}

/// A joined session: the snapshot to show first, then the live events after it.
pub struct Subscription {
    pub snapshot: SessionEvent,
    events: UnboundedReceiver<SessionEvent>,
    /// Items below this index are already in the snapshot.
    known_items: usize,
}

impl Subscription {
    /// The next live event, or `None` when the hub is gone. Items the snapshot already holds are skipped.
    pub async fn recv(&mut self) -> Option<SessionEvent> {
        loop {
            match self.events.recv().await? {
                SessionEvent::ItemCompleted { index, .. } if index < self.known_items => {}
                event => return Some(event),
            }
        }
    }
}

impl RunHub {
    pub fn new() -> Arc<Self> {
        Arc::default()
    }

    fn sessions(&self) -> MutexGuard<'_, HashMap<String, Live>> {
        self.sessions
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Publishes one run event to every subscriber of `session_id`.
    pub fn publish(&self, session_id: &str, event: AgentEvent) {
        let _span = tracing::info_span!("agent.publish").entered();
        let event = SessionEvent::from(event);
        let mut sessions = self.sessions();
        let live = sessions.entry(session_id.to_owned()).or_default();
        match &event {
            SessionEvent::TextDelta { item_id, text } => {
                match live.partial.iter_mut().find(|p| p.item_id == *item_id) {
                    Some(partial) => partial.text.push_str(text),
                    None => live.partial.push(PartialText {
                        item_id: item_id.clone(),
                        text: text.clone(),
                    }),
                }
            }
            SessionEvent::ItemCompleted {
                item: Item::Assistant(AssistantItem::Text { item_id, .. }),
                ..
            } => live.partial.retain(|partial| partial.item_id != *item_id),
            SessionEvent::State { state } if *state != SessionState::Running => {
                live.partial.clear();
                // The run stored its totals before it published its end.
                live.usage = None;
            }
            SessionEvent::FollowUpQueued { prompt } => live.queued.push(prompt.clone()),
            SessionEvent::SessionUsage { usage } => live.usage = Some(*usage),
            SessionEvent::FollowUpStarted | SessionEvent::FollowUpCancelled { .. }
                if !live.queued.is_empty() =>
            {
                live.queued.remove(0);
            }
            _ => {}
        }
        live.subscribers
            .retain(|subscriber| subscriber.send(event.clone()).is_ok());
        if live.subscribers.is_empty() && live.partial.is_empty() && live.queued.is_empty() {
            sessions.remove(session_id);
        }
    }

    /// The `emit` callback for a run of `session_id`.
    pub fn sink(self: &Arc<Self>, session_id: &str) -> impl FnMut(AgentEvent) + use<> {
        let hub = Arc::clone(self);
        let session_id = session_id.to_owned();
        move |event| hub.publish(&session_id, event)
    }

    /// How many subscribers are listening to `session_id`.
    pub fn subscriber_count(&self, session_id: &str) -> usize {
        self.sessions().get(session_id).map_or(0, |live| {
            live.subscribers.iter().filter(|s| !s.is_closed()).count()
        })
    }

    /// Joins a session: registers for live events first, then reads the store, so an item that is
    /// persisted and published in between shows up in both and the repeat is dropped.
    pub fn join(&self, store: &Store, session_id: &str) -> Result<Subscription, RunError> {
        let (sender, events) = unbounded_channel();
        let (mut partial, queued, live_usage) = {
            let mut sessions = self.sessions();
            let live = sessions.entry(session_id.to_owned()).or_default();
            live.subscribers.push(sender);
            (live.partial.clone(), live.queued.clone(), live.usage)
        };
        let session = store.session(session_id).map_err(|_| RunError::Storage)?;
        let items: Vec<Item> = load_transcript(store, session_id)?
            .iter()
            .map(Item::visible)
            .collect();
        // Text that completed after we registered is already an item; do not show it twice.
        partial.retain(|partial| {
            !items.iter().any(|item| {
                matches!(item, Item::Assistant(AssistantItem::Text { item_id, .. }) if *item_id == partial.item_id)
            })
        });
        let known_items = items.len();
        let usage = match live_usage {
            Some(usage) => usage,
            None => load_usage(store, session_id)?,
        };
        Ok(Subscription {
            snapshot: SessionEvent::Snapshot {
                state: session.state,
                items,
                partial,
                queued,
                usage,
            },
            events,
            known_items,
        })
    }
}
