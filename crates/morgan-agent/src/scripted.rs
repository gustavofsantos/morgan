//! In-memory provider for exercising agent turns without network access.

use crate::agent::{
    AssistantItem, Item, Provider, ProviderError, ProviderEvent, ProviderRequest, ProviderStream,
    Reasoning, ReasoningReplay, ToolCall, Usage,
};
use futures_util::{StreamExt, future::BoxFuture, stream};
use serde_json::Value;
use std::{collections::VecDeque, time::Duration};

/// The events of one scripted response.
pub type Script = Vec<Result<ProviderEvent, ProviderError>>;

/// Builds one scripted response the way a model streams it.
///
/// ```ignore
/// let script = Reply::new()
///     .reasoning("Looking at the board")
///     .tool_call("call_1", "board.read", json!({}))
///     .done();                                    // a confirmed response
/// let cut = Reply::new().text("msg", "Hel", 2).cut();                  // stream ends early
/// let failed = Reply::new().text("msg", "Hel", 2).fail(error);         // provider error mid-stream
/// ```
#[derive(Default)]
pub struct Reply {
    events: Script,
}

impl Reply {
    pub fn new() -> Self {
        Self::default()
    }

    /// Streams `text` as deltas of at most `chunk_chars` characters, then completes the item.
    pub fn text(mut self, item_id: &str, text: &str, chunk_chars: usize) -> Self {
        self = self.deltas(item_id, text, chunk_chars);
        self.events
            .push(Ok(ProviderEvent::Item(AssistantItem::Text {
                item_id: item_id.to_owned(),
                text: text.to_owned(),
                cut_off: false,
            })));
        self
    }

    /// Streams `text` as deltas only, as a response cut off before its item completed.
    pub fn deltas(mut self, item_id: &str, text: &str, chunk_chars: usize) -> Self {
        let chars: Vec<char> = text.chars().collect();
        for piece in chars.chunks(chunk_chars.max(1)) {
            self.events.push(Ok(ProviderEvent::TextDelta {
                item_id: item_id.to_owned(),
                text: piece.iter().collect(),
            }));
        }
        self
    }

    /// A reasoning item with a summary and no replay data.
    pub fn reasoning(self, summary: &str) -> Self {
        self.item(AssistantItem::Reasoning(Reasoning {
            summary: Some(summary.to_owned()),
            replay: None,
        }))
    }

    /// A reasoning item the provider can take back, scoped to `connection_id`.
    pub fn replayable_reasoning(self, connection_id: &str, bytes: &[u8]) -> Self {
        self.item(AssistantItem::Reasoning(Reasoning {
            summary: None,
            replay: Some(ReasoningReplay {
                connection_id: connection_id.to_owned(),
                bytes: bytes.to_vec(),
            }),
        }))
    }

    pub fn tool_call(self, id: &str, name: &str, arguments: Value) -> Self {
        self.item(AssistantItem::ToolCall(ToolCall {
            id: id.to_owned(),
            name: name.to_owned(),
            arguments,
        }))
    }

    pub fn item(mut self, item: AssistantItem) -> Self {
        self.events.push(Ok(ProviderEvent::Item(item)));
        self
    }

    pub fn usage(mut self, input_tokens: u64, output_tokens: u64) -> Self {
        self.events.push(Ok(ProviderEvent::Usage(Usage {
            input_tokens,
            output_tokens,
            cached_input_tokens: None,
            reasoning_tokens: None,
        })));
        self
    }

    /// Ends with the provider's confirmation: the loop may run the calls.
    pub fn done(mut self) -> Script {
        self.events.push(Ok(ProviderEvent::Completed));
        self.events
    }

    /// Ends with a provider error, as a stream that failed midway.
    pub fn fail(mut self, error: ProviderError) -> Script {
        self.events.push(Err(error));
        self.events
    }

    /// Ends without confirmation, as a connection that closed early.
    pub fn cut(self) -> Script {
        self.events
    }
}

/// A provider that answers each request with the next script, and remembers what each request sent.
pub struct ScriptedProvider {
    connection_id: String,
    scripts: VecDeque<Result<Script, ProviderError>>,
    requests: Vec<Vec<Item>>,
    hang: bool,
    delay: Option<Duration>,
}

impl ScriptedProvider {
    pub fn new(
        connection_id: impl Into<String>,
        scripts: impl IntoIterator<Item = Script>,
    ) -> Self {
        Self {
            connection_id: connection_id.into(),
            scripts: scripts.into_iter().map(Ok).collect(),
            requests: Vec::new(),
            hang: false,
            delay: None,
        }
    }

    /// Makes the next unanswered request fail to open with `error`, as an unreachable server
    /// would. Requests are answered in the order scripts and refusals were added.
    pub fn refusing(mut self, error: ProviderError) -> Self {
        self.scripts.push_back(Err(error));
        self
    }

    /// Adds one more response.
    pub fn then(mut self, script: Script) -> Self {
        self.scripts.push_back(Ok(script));
        self
    }

    /// Waits `delay` before each event, as a slow model would stream.
    pub fn paced(mut self, delay: Duration) -> Self {
        self.delay = Some(delay);
        self
    }

    /// Keeps every response stream open after its events, as a stalled connection would.
    pub fn hanging(mut self) -> Self {
        self.hang = true;
        self
    }

    pub fn requests(&self) -> &[Vec<Item>] {
        &self.requests
    }
}

impl Provider for ScriptedProvider {
    fn connection_id(&self) -> &str {
        &self.connection_id
    }

    fn stream<'a>(
        &'a mut self,
        request: ProviderRequest<'a>,
    ) -> BoxFuture<'a, Result<ProviderStream, ProviderError>> {
        let script = self.scripts.pop_front();
        let hang = self.hang;
        let delay = self.delay;
        self.requests
            .push(request.history.iter().map(|item| (*item).clone()).collect());
        Box::pin(async move {
            let script = script.ok_or_else(|| {
                ProviderError::new("scripted provider has no response for this request")
            })??;
            let events = stream::iter(script).then(move |event| async move {
                if let Some(delay) = delay {
                    tokio::time::sleep(delay).await;
                }
                event
            });
            Ok(if hang {
                events.chain(stream::pending()).boxed()
            } else {
                events.boxed()
            })
        })
    }
}
