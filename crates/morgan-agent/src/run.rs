//! The agent loop: one run answers a prompt (or continues the transcript) by asking the model,
//! running the tools it calls and asking again, until the model answers without calling a tool.
//!
//! A run is built from its parts and then driven:
//!
//! ```ignore
//! Run::new(&mut provider, &mut tools, &settings)
//!     .control(&control)          // Stop and queued follow-ups
//!     .persist(|index, item| ..)  // make each item durable before anyone sees it
//!     .view(&my_view)             // what part of the transcript each request sends
//!     .turn(&mut history, Some(prompt), |event| ..)
//!     .await
//! ```
//!
//! Invariants every run keeps, whatever ends it (completion, Stop, a provider error, a storage error):
//! - an item is persisted before it enters the history and before its event is emitted;
//! - text that was streaming when the run ended is stored as a cut-off item;
//! - every tool call in the history gets exactly one result before the run returns;
//! - tools run only after the provider confirmed the response (`ProviderEvent::Completed`);
//! - the first event is `State(Running)` and the last is the final state;
//! - a run makes at most its budget's requests ([`crate::agent::Budget`], or [`Run::max_requests`])
//!   and spends at most its budget's tokens, then pauses as [`RunError::TurnLimit`] or
//!   [`RunError::TokenLimit`] with every call answered;
//! - with a context window ([`Run::context_window`]), a request that would pass the compaction
//!   threshold compacts the transcript first (see [`crate::compaction`]); a failed summary fails
//!   the run as [`RunError::Compaction`] and leaves the transcript as it was;
//! - a request the provider refuses as retryable before streaming is asked again after each of
//!   [`RETRY_DELAYS`] (announced as [`AgentEvent::Retrying`]), then the run fails with that error.

use std::{
    borrow::Cow,
    collections::HashSet,
    panic::AssertUnwindSafe,
    time::{Duration, Instant},
};

use futures_util::{FutureExt, StreamExt};
use tracing::{Instrument, Span, field::Empty, info_span};

use crate::{
    agent::{
        AgentEvent, AssistantItem, Item, Prompt, Provider, ProviderErrorKind, ProviderEvent,
        ProviderRequest, ProviderStream, RunControl, RunError, RunState, Settings, ToolCall,
        ToolExecutor, ToolOutcome,
    },
    compaction::request_view,
};

/// How long a run waits before asking again after the provider refused a request as retryable
/// (a 503, an unreachable server). One retry per entry, so the wait is bounded.
pub const RETRY_DELAYS: [Duration; 3] = [
    Duration::from_secs(2),
    Duration::from_secs(5),
    Duration::from_secs(10),
];

/// The result a tool call gets when its run ends before the tool answered.
pub const INTERRUPTED: &str = "Tool call interrupted.";
/// The result a call to a tool outside the session's set gets.
pub const UNAVAILABLE: &str = "Tool is unavailable in this session.";
/// The result a call gets when its arguments are not a JSON object.
pub const INVALID_ARGUMENTS: &str = "Tool arguments must be a JSON object.";
/// The result a call gets when its tool panicked.
pub const TOOL_PANICKED: &str = "The tool failed unexpectedly.";

/// Chooses which stored items a request sends, and in what form. The default, [`Replayable`],
/// sends the transcript minus what the provider cannot take back, compacted where the transcript
/// says so ([`crate::compaction::request_view`]); the stored transcript never changes.
pub trait RequestView: Send + Sync {
    fn select<'h>(&self, history: &'h [Item], connection_id: &str) -> Vec<Cow<'h, Item>>;
}

/// Every item a provider can replay, in transcript order, compacted where marked.
pub struct Replayable;

impl RequestView for Replayable {
    fn select<'h>(&self, history: &'h [Item], connection_id: &str) -> Vec<Cow<'h, Item>> {
        request_view(history, connection_id)
    }
}

/// The items a request may send, ignoring compaction: see [`replays`].
pub fn replayable<'h>(history: &'h [Item], connection_id: &str) -> Vec<&'h Item> {
    (0..history.len())
        .filter(|&index| replays(history, index, connection_id))
        .map(|index| &history[index])
        .collect()
}

/// Whether a request may send the item at `index`: notices are for people only, compaction
/// markers shape the view and are not sent, and reasoning goes back only to the connection that
/// produced it and only when its output item follows it (providers reject a reasoning item on
/// its own).
pub fn replays(history: &[Item], index: usize, connection_id: &str) -> bool {
    match &history[index] {
        Item::Assistant(AssistantItem::Reasoning(reasoning)) => {
            matches!(
                history.get(index + 1),
                Some(Item::Assistant(
                    AssistantItem::Text { .. } | AssistantItem::ToolCall(_)
                ))
            ) && reasoning
                .replay
                .as_ref()
                .is_some_and(|replay| replay.connection_id == connection_id)
        }
        Item::Notice(_) | Item::Compaction(_) => false,
        _ => true,
    }
}

/// An interrupted result for every tool call in `history` that has none yet, in call order. A run
/// appends these before anything else, so a transcript never sends a call without its answer.
pub fn unanswered_results(history: &[Item]) -> Vec<Item> {
    let answered: HashSet<&str> = history
        .iter()
        .filter_map(|item| match item {
            Item::ToolResult { call_id, .. } => Some(call_id.as_str()),
            _ => None,
        })
        .collect();
    history
        .iter()
        .filter_map(|item| match item {
            Item::Assistant(AssistantItem::ToolCall(call))
                if !answered.contains(call.id.as_str()) =>
            {
                Some(Item::ToolResult {
                    call_id: call.id.clone(),
                    outcome: ToolOutcome::Error(INTERRUPTED.into()),
                })
            }
            _ => None,
        })
        .collect()
}

type Persist<'r> = Box<dyn FnMut(usize, &Item) -> Result<(), RunError> + Send + 'r>;

/// One run of the agent loop. See the module docs.
pub struct Run<'r> {
    provider: &'r mut dyn Provider,
    tools: &'r mut dyn ToolExecutor,
    settings: &'r Settings,
    control: RunControl,
    view: &'r dyn RequestView,
    persist: Persist<'r>,
    max_requests: u32,
    retry_delays: &'r [Duration],
    context_window: Option<u64>,
}

mod compact;

impl<'r> Run<'r> {
    /// A run that keeps its transcript in memory only, with its own [`RunControl`].
    pub fn new(
        provider: &'r mut dyn Provider,
        tools: &'r mut dyn ToolExecutor,
        settings: &'r Settings,
    ) -> Self {
        Self {
            provider,
            tools,
            settings,
            control: RunControl::new(),
            view: &Replayable,
            persist: Box::new(|_, _| Ok(())),
            max_requests: settings.budget.max_requests,
            retry_delays: &RETRY_DELAYS,
            context_window: None,
        }
    }

    /// The model's context window in tokens. With one, the run compacts the transcript before a
    /// request that would pass the threshold; without one (the default), it never compacts.
    pub fn context_window(mut self, window: Option<u64>) -> Self {
        self.context_window = window;
        self
    }

    /// Pauses the run with [`RunError::TurnLimit`] instead of making request number `limit` + 1.
    /// The settings' budget by default.
    pub fn max_requests(mut self, limit: u32) -> Self {
        self.max_requests = limit;
        self
    }

    /// The waits before each retry of a request refused as retryable; [`RETRY_DELAYS`] by default.
    /// Empty means no retry.
    pub fn retry_delays(mut self, delays: &'r [Duration]) -> Self {
        self.retry_delays = delays;
        self
    }

    /// Lets `control` stop this run and hold follow-ups for it.
    pub fn control(mut self, control: &RunControl) -> Self {
        self.control = control.clone();
        self
    }

    /// Chooses what each request sends; [`Replayable`] by default.
    pub fn view(mut self, view: &'r dyn RequestView) -> Self {
        self.view = view;
        self
    }

    /// Called with each complete item and its transcript index before the item enters the history
    /// or reaches `emit`. An error ends the run as [`RunError::Storage`]. App sessions persist
    /// through [`crate::session`], which also keeps the session's state.
    pub fn persist(
        mut self,
        persist: impl FnMut(usize, &Item) -> Result<(), RunError> + Send + 'r,
    ) -> Self {
        self.persist = Box::new(persist);
        self
    }

    /// Runs until the model answers without calling a tool, the run is stopped, or it fails.
    ///
    /// With a `prompt`, the run answers it. Without one, it continues the transcript as it is, for
    /// a retry after a failed request; a transcript with nothing to answer is refused.
    pub async fn turn(
        self,
        history: &mut Vec<Item>,
        prompt: Option<Prompt>,
        emit: impl FnMut(AgentEvent),
    ) -> Result<(), RunError> {
        let Run {
            provider,
            tools,
            settings,
            control,
            view,
            persist,
            max_requests,
            retry_delays,
            context_window,
        } = self;
        let span = info_span!(
            "agent.run",
            history_items = history.len(),
            tools = tools.definitions().len(),
            requests = Empty,
            tool_calls = Empty,
            outcome = Empty,
        );
        let mut state = Loop {
            provider,
            tools,
            settings,
            view,
            control: &control,
            history,
            emit,
            persist,
            max_requests,
            retry_delays,
            context_window,
            context: None,
            request_tokens: None,
            requests: 0,
            tokens: 0,
            tool_calls: 0,
            streaming: Vec::new(),
        };
        state.emit(AgentEvent::State(RunState::Running));
        let initial = state.finish_unanswered().and_then(|()| match prompt {
            Some(prompt) => state.append(Item::User(prompt)),
            None if state
                .history
                .iter()
                .any(|item| matches!(item, Item::User(_))) =>
            {
                Ok(())
            }
            None => Err(RunError::NothingToAnswer),
        });
        let mut result = match initial {
            // Dropping the loop future aborts the in-flight request and any running tool.
            Ok(()) => tokio::select! {
                biased;
                () = control.stopped() => Err(RunError::Stopped),
                result = state.run().instrument(span.clone()) => result,
            },
            Err(error) => Err(error),
        };
        if result.is_err()
            && (state.keep_streamed_text().is_err() || state.finish_unanswered().is_err())
        {
            result = Err(RunError::Storage);
        }
        span.record("requests", state.requests);
        span.record("tool_calls", state.tool_calls);
        span.record("outcome", outcome(&result));
        state.end(&result);
        result
    }
}

fn outcome(result: &Result<(), RunError>) -> &'static str {
    match result {
        Ok(()) => "completed",
        Err(RunError::Stopped) => "stopped",
        Err(RunError::TurnLimit(_)) => "turn_limit",
        Err(RunError::TokenLimit(_)) => "token_limit",
        Err(RunError::Provider(_)) => "provider_error",
        Err(RunError::Storage) => "storage_error",
        Err(_) => "failed",
    }
}

/// The state one run carries between requests.
struct Loop<'r, E> {
    provider: &'r mut dyn Provider,
    tools: &'r mut dyn ToolExecutor,
    settings: &'r Settings,
    view: &'r dyn RequestView,
    control: &'r RunControl,
    history: &'r mut Vec<Item>,
    emit: E,
    persist: Persist<'r>,
    max_requests: u32,
    retry_delays: &'r [Duration],
    context_window: Option<u64>,
    /// The size of the last request with usage (input plus output), and the history length when
    /// it completed: the base of the next request's estimate. `None` estimates from the items.
    context: Option<(u64, usize)>,
    /// The usage of the request in flight, until it completes.
    request_tokens: Option<u64>,
    requests: u32,
    /// Input plus output tokens the run's requests reported, for the token budget.
    tokens: u64,
    tool_calls: u32,
    /// Text streamed for items the provider has not completed, in arrival order. A stop drops
    /// the request mid-stream, so the run keeps this outside the request to save it afterwards.
    streaming: Vec<(String, String)>,
}

impl<E: FnMut(AgentEvent)> Loop<'_, E> {
    fn emit(&mut self, event: AgentEvent) {
        (self.emit)(event);
    }

    /// The run's last events: the error, if any, then the final state. A stop also cancels what
    /// was queued behind the run.
    fn end(&mut self, result: &Result<(), RunError>) {
        let state = match result {
            Ok(()) => RunState::Completed,
            Err(RunError::Stopped) => {
                self.control.cancel_queued(&mut self.emit);
                RunState::Stopped
            }
            Err(error) => {
                self.emit(AgentEvent::Error(error.clone()));
                if error.pauses() {
                    RunState::Paused
                } else {
                    RunState::Failed
                }
            }
        };
        self.emit(AgentEvent::State(state));
    }

    async fn run(&mut self) -> Result<(), RunError> {
        let mut call_ids: HashSet<String> = self
            .history
            .iter()
            .filter_map(|item| match item {
                Item::Assistant(AssistantItem::ToolCall(call)) => Some(call.id.clone()),
                _ => None,
            })
            .collect();
        loop {
            self.control.check()?;
            if self.requests >= self.max_requests {
                return Err(RunError::TurnLimit(self.max_requests));
            }
            if self.tokens >= self.settings.budget.max_tokens {
                return Err(RunError::TokenLimit(self.settings.budget.max_tokens));
            }
            self.compact().await?;
            self.requests += 1;
            // The request span closes before the tools run, so tool spans are its siblings.
            let span = info_span!(
                "agent.request",
                request = self.requests,
                history_items = self.history.len(),
                first_delta_ms = Empty,
                deltas = Empty,
                items = Empty,
            );
            let calls = self.request(&mut call_ids).instrument(span).await?;
            if calls.is_empty() {
                return Ok(());
            }
            for call in calls {
                self.control.check()?;
                self.call_tool(call).await?;
            }
        }
    }

    /// One request: streams deltas, persists each complete item, and returns the tool calls once
    /// the provider confirmed completion.
    #[expect(
        clippy::excessive_nesting,
        reason = "legacy: over the complexity limit; shrink it, never grow it"
    )]
    async fn request(&mut self, call_ids: &mut HashSet<String>) -> Result<Vec<ToolCall>, RunError> {
        let started = Instant::now();
        let mut events = self.open_stream().await?;
        let span = Span::current();
        let (mut deltas, mut items) = (0_u32, 0_u32);
        let mut calls = Vec::new();
        while let Some(event) = events.next().await {
            match event? {
                ProviderEvent::TextDelta { item_id, text } => {
                    if deltas == 0 {
                        span.record("first_delta_ms", millis(started.elapsed()));
                    }
                    deltas += 1;
                    match self.streaming.iter_mut().find(|(id, _)| *id == item_id) {
                        Some((_, streamed)) => streamed.push_str(&text),
                        None => self.streaming.push((item_id.clone(), text.clone())),
                    }
                    self.emit(AgentEvent::TextDelta { item_id, text });
                }
                ProviderEvent::Item(item) => {
                    if let AssistantItem::ToolCall(call) = &item {
                        if call.id.is_empty() || !call_ids.insert(call.id.clone()) {
                            return Err(RunError::InvalidToolCallId);
                        }
                        calls.push(call.clone());
                    }
                    items += 1;
                    if let AssistantItem::Text { item_id, .. } = &item {
                        self.streaming.retain(|(id, _)| id != item_id);
                    }
                    self.append(Item::Assistant(item))?;
                }
                ProviderEvent::Usage(usage) => {
                    self.tokens = self.tokens.saturating_add(usage.total());
                    self.request_tokens = Some(usage.total());
                    self.emit(AgentEvent::Usage(usage));
                }
                ProviderEvent::Completed => {
                    self.streaming.clear();
                    let size = self.request_tokens.take();
                    self.context = size.map(|size| (size, self.history.len())).or(self.context);
                    span.record("deltas", deltas);
                    span.record("items", items);
                    return Ok(calls);
                }
            }
        }
        Err(RunError::IncompleteStream)
    }

    /// Opens the request's stream. A refusal the provider marks retryable (a 503, an unreachable
    /// server) is asked again after each of the run's retry delays; nothing was streamed yet, so
    /// asking again repeats nothing. The last refusal fails the request.
    async fn open_stream(&mut self) -> Result<ProviderStream, RunError> {
        let view = self
            .view
            .select(self.history, self.provider.connection_id());
        let history: Vec<&Item> = view.iter().map(AsRef::as_ref).collect();
        let attempts = u32::try_from(self.retry_delays.len()).unwrap_or(u32::MAX);
        let mut delays = self.retry_delays.iter().zip(1..);
        loop {
            let opened = self
                .provider
                .stream(ProviderRequest {
                    history: &history,
                    tools: self.tools.definitions(),
                    settings: self.settings,
                })
                .await;
            let error = match opened {
                Err(error) if error.kind == ProviderErrorKind::Retryable => error,
                opened => return Ok(opened?),
            };
            let Some((delay, attempt)) = delays.next() else {
                return Err(error.into());
            };
            tracing::info!(attempt, attempts, "provider unavailable; retrying");
            (self.emit)(AgentEvent::Retrying {
                attempt,
                attempts,
                delay_ms: millis(*delay),
            });
            tokio::time::sleep(*delay).await;
        }
    }

    /// Runs one call and records its result. A tool never fails the run: whatever goes wrong
    /// becomes an error result the model can read and act on.
    async fn call_tool(&mut self, call: ToolCall) -> Result<(), RunError> {
        self.tool_calls += 1;
        self.emit(AgentEvent::ToolStarted {
            call_id: call.id.clone(),
        });
        let known = self
            .tools
            .definitions()
            .iter()
            .any(|tool| tool.name == call.name);
        // A name outside the session's tools is model output, not ours to log.
        let name = if known {
            call.name.as_str()
        } else {
            "unregistered"
        };
        let span = info_span!("agent.tool", tool = name, outcome = Empty);
        let (outcome, label) = if !known {
            (ToolOutcome::Error(UNAVAILABLE.into()), "unavailable")
        } else if !call.arguments.is_object() {
            (
                ToolOutcome::Error(INVALID_ARGUMENTS.into()),
                "invalid_arguments",
            )
        } else {
            match AssertUnwindSafe(self.tools.execute(&call))
                .catch_unwind()
                .instrument(span.clone())
                .await
            {
                Ok(outcome @ ToolOutcome::Success(_)) => (outcome, "ok"),
                Ok(outcome @ ToolOutcome::Error(_)) => (outcome, "error"),
                Err(_) => {
                    tracing::error!(tool = name, "tool panicked");
                    (ToolOutcome::Error(TOOL_PANICKED.into()), "panicked")
                }
            }
        };
        span.record("outcome", label);
        drop(span);
        let succeeded = matches!(outcome, ToolOutcome::Success(_));
        self.append(Item::ToolResult {
            call_id: call.id.clone(),
            outcome,
        })?;
        self.emit(AgentEvent::ToolFinished {
            call_id: call.id,
            succeeded,
        });
        Ok(())
    }

    /// Stores text that was streaming when the run ended as a cut-off assistant item, so the
    /// reader keeps what they saw and the next request tells the model what it already said.
    fn keep_streamed_text(&mut self) -> Result<(), RunError> {
        for (item_id, text) in std::mem::take(&mut self.streaming) {
            if !text.is_empty() {
                self.append(Item::Assistant(AssistantItem::Text {
                    text,
                    item_id,
                    cut_off: true,
                }))?;
            }
        }
        Ok(())
    }

    /// Answers every call that has no result yet, so the next request has no dangling call.
    fn finish_unanswered(&mut self) -> Result<(), RunError> {
        for result in unanswered_results(self.history) {
            self.append(result)?;
        }
        Ok(())
    }

    /// Persists `item`, adds it to the history and emits what may be shown of it.
    fn append(&mut self, item: Item) -> Result<(), RunError> {
        let index = self.history.len();
        (self.persist)(index, &item)?;
        let visible = item.visible();
        self.history.push(item);
        self.emit(AgentEvent::ItemCompleted {
            index,
            item: visible,
        });
        Ok(())
    }
}

fn millis(duration: Duration) -> u64 {
    u64::try_from(duration.as_millis()).unwrap_or(u64::MAX)
}
