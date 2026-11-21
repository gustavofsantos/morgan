//! Provider-neutral transcript and turn execution.

use futures_util::{StreamExt, future::BoxFuture, stream::BoxStream};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashSet, VecDeque};
use std::sync::{Arc, Mutex};
use thiserror::Error;
use tokio::sync::watch;
use tracing::{Instrument, info_span};

#[derive(Clone, PartialEq, Serialize, Deserialize)]
pub enum Item {
    User(Prompt),
    Assistant(AssistantItem),
    ToolResult {
        call_id: String,
        outcome: ToolOutcome,
    },
    Notice(String),
}

#[derive(Clone, PartialEq, Serialize, Deserialize)]
pub struct Prompt {
    pub text: String,
    pub attachments: Vec<Attachment>,
}

#[derive(Clone, PartialEq, Serialize, Deserialize)]
pub struct Attachment {
    pub media_type: String,
    pub data: Vec<u8>,
}

#[derive(Clone, PartialEq, Serialize, Deserialize)]
pub enum AssistantItem {
    Text { text: String, item_id: String },
    Reasoning(Reasoning),
    ToolCall(ToolCall),
}

#[derive(Clone, PartialEq, Serialize, Deserialize)]
pub struct Reasoning {
    pub summary: Option<String>,
    pub replay: Option<ReasoningReplay>,
}

/// Opaque continuation data scoped to the provider and connection that emitted it.
#[derive(Clone, PartialEq, Serialize, Deserialize)]
pub struct ReasoningReplay {
    pub connection_id: String,
    pub bytes: Vec<u8>,
}

#[derive(Clone, PartialEq, Serialize, Deserialize)]
pub struct ToolCall {
    pub id: String,
    pub name: String,
    pub arguments: Value,
}

#[derive(Clone, PartialEq, Serialize, Deserialize)]
pub enum ToolOutcome {
    Success(Value),
    Error(String),
}

pub struct ToolDefinition {
    pub name: String,
    pub description: String,
    pub input_schema: Value,
}

pub trait ToolExecutor: Send {
    fn definitions(&self) -> &[ToolDefinition];
    fn execute<'a>(&'a mut self, call: &'a ToolCall) -> BoxFuture<'a, ToolOutcome>;
}

#[derive(Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct ModelCapabilities {
    pub context_window: Option<u64>,
    pub reasoning_efforts: Vec<String>,
    pub image_input: bool,
    pub tool_calling: bool,
}

#[derive(Serialize)]
pub struct Model {
    pub id: String,
    pub display_name: String,
    pub capabilities: ModelCapabilities,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Settings {
    pub model: String,
    pub instructions: Option<String>,
    pub reasoning_effort: Option<String>,
}

pub struct ProviderRequest<'a> {
    /// All replayable items in transcript order.
    pub history: &'a [&'a Item],
    pub tools: &'a [ToolDefinition],
    pub settings: &'a Settings,
}

pub type ProviderStream = BoxStream<'static, Result<ProviderEvent, ProviderError>>;

pub trait Provider: Send {
    /// Identity of the wire protocol and account connection, for reasoning replay.
    fn connection_id(&self) -> &str;
    fn stream<'a>(
        &'a mut self,
        request: ProviderRequest<'a>,
    ) -> BoxFuture<'a, Result<ProviderStream, ProviderError>>;
}

#[derive(Serialize, Deserialize)]
pub enum ProviderEvent {
    TextDelta {
        item_id: String,
        text: String,
    },
    Item(AssistantItem),
    Usage(Usage),
    /// The provider confirmed completion. The loop may now dispatch the tool calls.
    Completed,
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Usage {
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub cached_input_tokens: Option<u64>,
    pub reasoning_tokens: Option<u64>,
}

#[derive(Clone, Debug, Error, PartialEq, Eq, Serialize, Deserialize)]
#[error("{message}")]
pub struct ProviderError {
    /// A display-safe description supplied by the adapter.
    pub message: String,
    #[serde(default)]
    pub kind: ProviderErrorKind,
    pub failure: Option<Box<ProviderFailure>>,
    pub usage_url: Option<String>,
}

impl ProviderError {
    pub fn new(message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            kind: ProviderErrorKind::Other,
            failure: None,
            usage_url: None,
        }
    }
}

#[derive(Clone, Copy, Debug, Default, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProviderErrorKind {
    SignedOut,
    PlanDisabled,
    UsageLimit,
    Retryable,
    UnsupportedCapability,
    NotEligible,
    StreamFailed,
    StreamIncomplete,
    StreamInterrupted,
    #[default]
    Other,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub struct ProviderFailure {
    pub status: Option<u16>,
    pub code: Option<String>,
    pub param: Option<String>,
    pub request_id: Option<String>,
}

#[derive(Clone, Debug, Error, PartialEq, Eq)]
pub enum RunError {
    #[error(transparent)]
    Provider(#[from] ProviderError),
    #[error("the provider stream ended before completion")]
    IncompleteStream,
    #[error("the provider returned an empty or repeated tool call ID")]
    InvalidToolCallId,
    #[error("could not persist the session")]
    Storage,
    #[error("the run was stopped")]
    Stopped,
}

/// Lets the user stop a run and holds follow-up prompts sent while it is active.
#[derive(Clone)]
pub struct RunControl {
    stop: Arc<watch::Sender<bool>>,
    queue: Arc<Mutex<VecDeque<Prompt>>>,
}

impl Default for RunControl {
    fn default() -> Self {
        Self {
            stop: Arc::new(watch::channel(false).0),
            queue: Arc::default(),
        }
    }
}

impl RunControl {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn stop(&self) {
        self.stop.send_replace(true);
    }

    pub fn is_stopped(&self) -> bool {
        *self.stop.borrow()
    }

    /// Queues a follow-up prompt behind the active run.
    pub fn enqueue(&self, prompt: Prompt) {
        self.queue.lock().unwrap().push_back(prompt);
    }

    /// Takes the next queued follow-up, if the run completed normally.
    pub fn next_follow_up(&self) -> Option<Prompt> {
        self.queue.lock().unwrap().pop_front()
    }

    async fn stopped(&self) {
        let mut rx = self.stop.subscribe();
        let _ = rx.wait_for(|stopped| *stopped).await;
    }

    fn check(&self) -> Result<(), RunError> {
        if self.is_stopped() {
            Err(RunError::Stopped)
        } else {
            Ok(())
        }
    }

    /// Drops every queued follow-up, telling `emit` about each.
    pub fn cancel_queued(&self, emit: &mut impl FnMut(AgentEvent)) {
        let cancelled: Vec<_> = self.queue.lock().unwrap().drain(..).collect();
        for prompt in cancelled {
            emit(AgentEvent::FollowUpCancelled { prompt });
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum RunState {
    Running,
    Completed,
    Failed,
    Stopped,
}

pub enum AgentEvent {
    State(RunState),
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
    Usage(Usage),
    /// A follow-up was queued behind the active run.
    FollowUpQueued {
        prompt: Prompt,
    },
    /// The oldest queued follow-up left the queue because its own run is starting.
    FollowUpStarted,
    /// A queued follow-up was dropped because the run was stopped.
    FollowUpCancelled {
        prompt: Prompt,
    },
    Error(RunError),
}

/// Run an in-memory turn, useful for provider tests and transient transcripts.
/// Persistent app sessions must use [`crate::session::run_session_turn`].
pub async fn run_turn(
    provider: &mut dyn Provider,
    tools: &mut dyn ToolExecutor,
    settings: &Settings,
    history: &mut Vec<Item>,
    prompt: Prompt,
    emit: impl FnMut(AgentEvent),
) -> Result<(), RunError> {
    run_turn_with_persistence(
        provider,
        tools,
        settings,
        history,
        prompt,
        (&RunControl::new(), emit),
        |_, _| Ok(()),
    )
    .await
}

/// Persists each complete item before adding it to history or emitting it to the UI.
pub(crate) async fn run_turn_with_persistence(
    provider: &mut dyn Provider,
    tools: &mut dyn ToolExecutor,
    settings: &Settings,
    history: &mut Vec<Item>,
    prompt: Prompt,
    (control, mut emit): (&RunControl, impl FnMut(AgentEvent)),
    mut persist: impl FnMut(usize, &Item) -> Result<(), RunError>,
) -> Result<(), RunError> {
    let span = info_span!(
        "agent.run",
        history_items = history.len(),
        tools = tools.definitions().len()
    );
    emit(AgentEvent::State(RunState::Running));
    let initial = finish_unanswered(history, &mut emit, &mut persist)
        .and_then(|()| append(history, Item::User(prompt), &mut emit, &mut persist));
    let mut result = match initial {
        Ok(()) => {
            // Dropping the turn future aborts the in-flight request and running tools.
            tokio::select! {
                biased;
                () = control.stopped() => Err(RunError::Stopped),
                result = continue_turn(
                    provider, tools, settings, history, control, &mut emit, &mut persist,
                )
                .instrument(span) => result,
            }
        }
        Err(error) => Err(error),
    };
    if result.is_err() && finish_unanswered(history, &mut emit, &mut persist).is_err() {
        result = Err(RunError::Storage);
    }
    match &result {
        Ok(()) => emit(AgentEvent::State(RunState::Completed)),
        Err(RunError::Stopped) => {
            control.cancel_queued(&mut emit);
            emit(AgentEvent::State(RunState::Stopped));
        }
        Err(error) => {
            emit(AgentEvent::Error(error.clone()));
            emit(AgentEvent::State(RunState::Failed));
        }
    }
    result
}

async fn continue_turn(
    provider: &mut dyn Provider,
    tools: &mut dyn ToolExecutor,
    settings: &Settings,
    history: &mut Vec<Item>,
    control: &RunControl,
    emit: &mut impl FnMut(AgentEvent),
    persist: &mut impl FnMut(usize, &Item) -> Result<(), RunError>,
) -> Result<(), RunError> {
    let mut call_ids: HashSet<_> = history
        .iter()
        .filter_map(|item| match item {
            Item::Assistant(AssistantItem::ToolCall(call)) => Some(call.id.clone()),
            _ => None,
        })
        .collect();
    loop {
        control.check()?;
        let span = info_span!(
            "agent.request",
            history_items = history.len(),
            tools = tools.definitions().len()
        );
        let calls = request_items(
            provider,
            tools.definitions(),
            settings,
            history,
            &mut call_ids,
            emit,
            persist,
        )
        .instrument(span)
        .await?;
        if calls.is_empty() {
            return Ok(());
        }
        for (index, call) in calls.into_iter().enumerate() {
            control.check()?;
            emit(AgentEvent::ToolStarted {
                call_id: call.id.clone(),
            });
            let outcome = if tools
                .definitions()
                .iter()
                .any(|tool| tool.name == call.name)
            {
                tools
                    .execute(&call)
                    .instrument(info_span!("agent.tool", index))
                    .await
            } else {
                ToolOutcome::Error("Tool is unavailable in this session.".into())
            };
            let succeeded = matches!(outcome, ToolOutcome::Success(_));
            let id = call.id;
            append(
                history,
                Item::ToolResult {
                    call_id: id.clone(),
                    outcome,
                },
                emit,
                persist,
            )?;
            emit(AgentEvent::ToolFinished {
                call_id: id,
                succeeded,
            });
        }
    }
}

async fn request_items(
    provider: &mut dyn Provider,
    tools: &[ToolDefinition],
    settings: &Settings,
    history: &mut Vec<Item>,
    call_ids: &mut HashSet<String>,
    emit: &mut impl FnMut(AgentEvent),
    persist: &mut impl FnMut(usize, &Item) -> Result<(), RunError>,
) -> Result<Vec<ToolCall>, RunError> {
    let mut events = {
        let replay: Vec<_> = history
            .iter()
            .enumerate()
            .filter(|(index, item)| match item {
                // A reasoning item must be followed by its output item, or the provider rejects it.
                Item::Assistant(AssistantItem::Reasoning(reasoning)) => {
                    matches!(
                        history.get(index + 1),
                        Some(Item::Assistant(
                            AssistantItem::Text { .. } | AssistantItem::ToolCall(_)
                        ))
                    ) && reasoning
                        .replay
                        .as_ref()
                        .is_some_and(|data| data.connection_id == provider.connection_id())
                }
                Item::Notice(_) => false,
                _ => true,
            })
            .map(|(_, item)| item)
            .collect();
        provider
            .stream(ProviderRequest {
                history: &replay,
                tools,
                settings,
            })
            .await?
    };
    let mut calls = Vec::new();
    while let Some(event) = events.next().await {
        match event? {
            ProviderEvent::TextDelta { item_id, text } => {
                emit(AgentEvent::TextDelta { item_id, text })
            }
            ProviderEvent::Item(complete) => {
                if let AssistantItem::ToolCall(call) = &complete {
                    if call.id.is_empty() || !call_ids.insert(call.id.clone()) {
                        return Err(RunError::InvalidToolCallId);
                    }
                    calls.push(call.clone());
                }
                append(history, Item::Assistant(complete), emit, persist)?;
            }
            ProviderEvent::Usage(usage) => emit(AgentEvent::Usage(usage)),
            ProviderEvent::Completed => return Ok(calls),
        }
    }
    Err(RunError::IncompleteStream)
}

fn finish_unanswered(
    history: &mut Vec<Item>,
    emit: &mut impl FnMut(AgentEvent),
    persist: &mut impl FnMut(usize, &Item) -> Result<(), RunError>,
) -> Result<(), RunError> {
    let answered: HashSet<_> = history
        .iter()
        .filter_map(|item| match item {
            Item::ToolResult { call_id, .. } => Some(call_id.as_str()),
            _ => None,
        })
        .collect();
    let unanswered: Vec<_> = history
        .iter()
        .filter_map(|item| match item {
            Item::Assistant(AssistantItem::ToolCall(call))
                if !answered.contains(call.id.as_str()) =>
            {
                Some(call.id.clone())
            }
            _ => None,
        })
        .collect();
    for call_id in unanswered {
        append(
            history,
            Item::ToolResult {
                call_id,
                outcome: ToolOutcome::Error("Tool call interrupted.".into()),
            },
            emit,
            persist,
        )?;
    }
    Ok(())
}

fn append(
    history: &mut Vec<Item>,
    item: Item,
    emit: &mut impl FnMut(AgentEvent),
    persist: &mut impl FnMut(usize, &Item) -> Result<(), RunError>,
) -> Result<(), RunError> {
    let index = history.len();
    persist(index, &item)?;
    let visible_item = match &item {
        Item::Assistant(AssistantItem::Reasoning(reasoning)) => {
            Item::Assistant(AssistantItem::Reasoning(Reasoning {
                summary: reasoning.summary.clone(),
                replay: None,
            }))
        }
        other => other.clone(),
    };
    history.push(item);
    emit(AgentEvent::ItemCompleted {
        index,
        item: visible_item,
    });
    Ok(())
}
