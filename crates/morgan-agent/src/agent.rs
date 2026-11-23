//! Provider-neutral transcript and turn execution.

use futures_util::{future::BoxFuture, stream::BoxStream};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::VecDeque;
use std::sync::{Arc, Mutex, MutexGuard};
use thiserror::Error;
use tokio::sync::watch;

#[derive(Clone, PartialEq, Serialize, Deserialize)]
pub enum Item {
    User(Prompt),
    Assistant(AssistantItem),
    ToolResult {
        call_id: String,
        outcome: ToolOutcome,
    },
    Notice(String),
    /// Where the request view changes: requests send less of what came before (see
    /// [`crate::compaction`]). The items before it stay in the store as they were.
    Compaction(Compaction),
}

/// A compaction point in the transcript. Requests after it send the items before `through`
/// shortened: as `summary` when there is one, else with the bodies of large tool results left out.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Compaction {
    /// The index of the first item requests still send in full (the start of a turn).
    pub through: usize,
    /// The session's model's summary of every item before `through`.
    pub summary: Option<String>,
}

impl Item {
    /// A copy that is safe to show: provider continuation bytes never leave the core.
    pub fn visible(&self) -> Item {
        match self {
            Item::Assistant(AssistantItem::Reasoning(reasoning)) => {
                Item::Assistant(AssistantItem::Reasoning(Reasoning {
                    summary: reasoning.summary.clone(),
                    replay: None,
                }))
            }
            other => other.clone(),
        }
    }

    /// The `kind` column a stored item carries.
    pub fn kind(&self) -> &'static str {
        match self {
            Item::User(_) => "user",
            Item::Assistant(AssistantItem::Text { .. }) => "assistant_text",
            Item::Assistant(AssistantItem::Reasoning(_)) => "reasoning",
            Item::Assistant(AssistantItem::ToolCall(_)) => "tool_call",
            Item::ToolResult { .. } => "tool_result",
            Item::Notice(_) => "notice",
            Item::Compaction(_) => "compaction",
        }
    }
}

#[derive(Clone, PartialEq, Serialize, Deserialize)]
pub struct Prompt {
    pub text: String,
    pub attachments: Vec<Attachment>,
}

#[derive(Clone, PartialEq, Serialize, Deserialize)]
pub struct Attachment {
    pub media_type: String,
    #[serde(with = "base64_bytes")]
    pub data: Vec<u8>,
}

#[derive(Clone, PartialEq, Serialize, Deserialize)]
pub enum AssistantItem {
    Text {
        text: String,
        item_id: String,
        /// The run stopped or its stream failed while this text was streaming: it is what the
        /// reader saw, not a complete answer.
        #[serde(default, skip_serializing_if = "is_false")]
        cut_off: bool,
    },
    Reasoning(Reasoning),
    ToolCall(ToolCall),
}

fn is_false(value: &bool) -> bool {
    !*value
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
    #[serde(with = "base64_bytes")]
    pub bytes: Vec<u8>,
}

/// Bytes as a base64 string: a JSON number array costs about 3.5 bytes per byte and parses slowly,
/// and every run start reads the whole transcript. Arrays written by earlier builds still read.
mod base64_bytes {
    use base64::{Engine, engine::general_purpose::STANDARD};
    use serde::{Deserialize, Deserializer, Serializer, de::Error};

    pub fn serialize<S: Serializer>(bytes: &[u8], serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(&STANDARD.encode(bytes))
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(deserializer: D) -> Result<Vec<u8>, D::Error> {
        #[derive(Deserialize)]
        #[serde(untagged)]
        enum Stored {
            Base64(String),
            Array(Vec<u8>),
        }
        match Stored::deserialize(deserializer)? {
            Stored::Base64(text) => STANDARD.decode(text).map_err(D::Error::custom),
            Stored::Array(bytes) => Ok(bytes),
        }
    }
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
    /// How far one run may go before it pauses. Sessions saved before budgets get the defaults.
    #[serde(default)]
    pub budget: Budget,
}

/// The most one run may spend before it pauses with [`RunError::TurnLimit`] or
/// [`RunError::TokenLimit`]. The person continues it from there.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Budget {
    /// Requests to the model. A fix-and-test loop easily takes a hundred.
    pub max_requests: u32,
    /// Input plus output tokens over all of the run's requests, as the provider reports them.
    pub max_tokens: u64,
}

impl Budget {
    pub const DEFAULT_MAX_REQUESTS: u32 = 300;
    pub const DEFAULT_MAX_TOKENS: u64 = 20_000_000;
}

impl Default for Budget {
    fn default() -> Self {
        Self {
            max_requests: Self::DEFAULT_MAX_REQUESTS,
            max_tokens: Self::DEFAULT_MAX_TOKENS,
        }
    }
}

pub struct ProviderRequest<'a> {
    /// What the request view sends, in order: replayable items, with compacted ones shortened.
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

impl Usage {
    /// Input plus output: what one request spent, and what its run's token budget counts.
    pub fn total(&self) -> u64 {
        self.input_tokens.saturating_add(self.output_tokens)
    }
}

/// A session's token totals over every request it made, kept with the session.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct SessionUsage {
    pub input_tokens: u64,
    pub output_tokens: u64,
    /// Input tokens the provider served from its prompt cache (part of `input_tokens`).
    pub cached_input_tokens: u64,
    pub reasoning_tokens: u64,
    pub requests: u64,
}

impl SessionUsage {
    /// Adds one request's usage.
    pub fn add(&mut self, usage: &Usage) {
        self.input_tokens = self.input_tokens.saturating_add(usage.input_tokens);
        self.output_tokens = self.output_tokens.saturating_add(usage.output_tokens);
        self.cached_input_tokens = self
            .cached_input_tokens
            .saturating_add(usage.cached_input_tokens.unwrap_or(0));
        self.reasoning_tokens = self
            .reasoning_tokens
            .saturating_add(usage.reasoning_tokens.unwrap_or(0));
        self.requests = self.requests.saturating_add(1);
    }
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
    #[error("This run reached its budget of {0} requests to the model. Continue to let it go on.")]
    TurnLimit(u32),
    #[error("This run reached its budget of {0} tokens. Continue to let it go on.")]
    TokenLimit(u64),
    #[error("there is no message to answer")]
    NothingToAnswer,
    /// Summarizing older items failed; the transcript is as it was, and a retry tries again.
    #[error("Could not compact the conversation: {0}")]
    Compaction(ProviderError),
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
        self.queue().push_back(prompt);
    }

    fn queue(&self) -> MutexGuard<'_, VecDeque<Prompt>> {
        self.queue
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Takes the next queued follow-up, if the run completed normally.
    pub fn next_follow_up(&self) -> Option<Prompt> {
        self.queue().pop_front()
    }

    pub(crate) async fn stopped(&self) {
        let mut rx = self.stop.subscribe();
        let _ = rx.wait_for(|stopped| *stopped).await;
    }

    pub(crate) fn check(&self) -> Result<(), RunError> {
        if self.is_stopped() {
            Err(RunError::Stopped)
        } else {
            Ok(())
        }
    }

    /// Drops every queued follow-up, telling `emit` about each.
    pub fn cancel_queued(&self, emit: &mut impl FnMut(AgentEvent)) {
        let cancelled: Vec<_> = self.queue().drain(..).collect();
        for prompt in cancelled {
            emit(AgentEvent::FollowUpCancelled { prompt });
        }
    }
}

impl RunError {
    /// Whether the run pauses instead of failing: it reached its budget or the plan's usage limit.
    /// A paused session keeps what was queued behind it and waits for the person to continue.
    pub fn pauses(&self) -> bool {
        match self {
            RunError::TurnLimit(_) | RunError::TokenLimit(_) => true,
            RunError::Provider(error) | RunError::Compaction(error) => {
                error.kind == ProviderErrorKind::UsageLimit
            }
            _ => false,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum RunState {
    Running,
    Completed,
    Failed,
    Stopped,
    /// Reached its budget or a usage limit; see [`RunError::pauses`].
    Paused,
}

pub enum AgentEvent {
    State(RunState),
    TextDelta {
        item_id: String,
        text: String,
    },
    /// `item` is already [`Item::visible`]: the loop strips continuation bytes before emitting.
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
    /// The session's totals after a request's usage was added. Sent by session runs only.
    SessionUsage(SessionUsage),
    /// The model could not be reached; the run waits `delay_ms` and asks again. `attempt` counts
    /// from 1 up to `attempts`; after the last the run fails with the provider's error.
    Retrying {
        attempt: u32,
        attempts: u32,
        delay_ms: u64,
    },
    /// The transcript passed the compaction threshold; the run is summarizing older items before
    /// its next request. A compaction item or an error follows.
    Compacting,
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

/// Runs an in-memory turn, for provider tests and transient transcripts. Persistent app sessions
/// use [`crate::session::run_session_turn`]; anything else builds a [`crate::run::Run`].
#[expect(
    clippy::too_many_arguments,
    reason = "legacy: over the complexity limit; shrink it, never grow it"
)]
pub async fn run_turn(
    provider: &mut dyn Provider,
    tools: &mut dyn ToolExecutor,
    settings: &Settings,
    history: &mut Vec<Item>,
    prompt: Prompt,
    emit: impl FnMut(AgentEvent),
) -> Result<(), RunError> {
    crate::run::Run::new(provider, tools, settings)
        .turn(history, Some(prompt), emit)
        .await
}
