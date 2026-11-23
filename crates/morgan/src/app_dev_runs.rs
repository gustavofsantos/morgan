//! Dev-only runs for the browser bridge and `pnpm e2e` (debug builds with `dev-browser`): a
//! one-off scripted run, seeded transcripts, and the fake model behind `MORGAN_AGENT_PROVIDER=fake`.
//! Release builds do not contain this module (CI greps the release binary).

use std::time::Duration;

use futures_util::{StreamExt, future::BoxFuture, stream};
use morgan_agent::{
    agent::{
        AssistantItem, Item, Prompt, Provider, ProviderError, ProviderErrorKind, ProviderRequest,
        ProviderStream, Reasoning, RunControl, ToolCall, ToolDefinition, ToolExecutor, ToolOutcome,
    },
    scripted::{Reply, ScriptedProvider},
    session::{append_item, run_session_turn_with_control},
    tools::NoTools,
};
use morgan_core::Store;
use serde::Deserialize;
use serde_json::json;

use crate::app::{AppState, lock};

/// What the scripted model says, and how slowly.
#[derive(Debug, Deserialize)]
#[serde(default)]
pub(crate) struct ScriptedRun {
    pub(crate) prompt: String,
    pub(crate) text: String,
    pub(crate) chunk_chars: usize,
    pub(crate) delay_ms: u64,
}

impl Default for ScriptedRun {
    fn default() -> Self {
        Self {
            prompt: "Hello".to_owned(),
            text: "This is a scripted reply, streamed in small pieces.".to_owned(),
            chunk_chars: 4,
            delay_ms: 30,
        }
    }
}

/// How many items to add to a session's transcript, for long-transcript checks.
#[derive(Debug, Deserialize)]
#[serde(default)]
pub(crate) struct Seed {
    pub(crate) items: usize,
}

impl Default for Seed {
    fn default() -> Self {
        Self { items: 500 }
    }
}

fn prompt(text: impl Into<String>) -> Prompt {
    Prompt {
        text: text.into(),
        attachments: Vec::new(),
    }
}

/// The `n`th item of a seeded transcript: exchanges of a question, a reasoning summary, a tool
/// call and its result, and an answer whose length varies, as a long working session reads.
fn seeded_item(n: usize) -> Item {
    let exchange = n / 5;
    match n % 5 {
        0 => Item::User(prompt(format!(
            "Step {exchange}: check the next part of the board."
        ))),
        1 => Item::Assistant(AssistantItem::Reasoning(Reasoning {
            summary: Some(format!("Reading the product cards for step {exchange}.")),
            replay: None,
        })),
        2 => Item::Assistant(AssistantItem::ToolCall(ToolCall {
            id: format!("seed-call-{exchange}"),
            name: "board.read".to_owned(),
            arguments: json!({ "step": exchange }),
        })),
        3 => Item::ToolResult {
            call_id: format!("seed-call-{exchange}"),
            outcome: ToolOutcome::Success(json!({ "nodes": exchange % 7 })),
        },
        _ => Item::Assistant(AssistantItem::Text {
            item_id: format!("seed-answer-{exchange}"),
            text: "Checked. These product cards match the spring catalogue prices. "
                .repeat(1 + exchange % 6),
            cut_off: false,
        }),
    }
}

impl AppState {
    /// Starts a scripted run of `session_id` in the background. The run uses its own store
    /// connection, so it never holds the app's store lock while it waits for the model.
    pub(crate) fn start_scripted_run(
        &self,
        session_id: String,
        run: ScriptedRun,
    ) -> Result<(), String> {
        let path = lock(self)?
            .store
            .status()
            .map_err(|error| error.to_string())?
            .path;
        let mut store = Store::open(&path).map_err(|error| error.to_string())?;
        let hub = self.run_hub().clone();
        let script = Reply::new()
            .text("reply", &run.text, run.chunk_chars)
            .done();
        let mut provider =
            ScriptedProvider::new("scripted", [script]).paced(Duration::from_millis(run.delay_ms));
        let prompt = prompt(run.prompt);
        tokio::spawn(async move {
            let sink = hub.sink(&session_id);
            let result = run_session_turn_with_control(
                &mut store,
                &session_id,
                &mut provider,
                &mut NoTools,
                prompt,
                &RunControl::new(),
                sink,
            )
            .await;
            if let Err(error) = result {
                tracing::warn!(%error, "scripted run failed");
            }
        });
        Ok(())
    }

    /// Appends `seed.items` stored items to an idle session, for long-transcript checks. Open
    /// workspaces see them on their next subscription.
    pub(crate) fn seed_session(&self, session_id: String, seed: Seed) -> Result<(), String> {
        let mut core = lock(self)?;
        let start = core
            .store
            .session_items(&session_id)
            .map_err(|error| error.to_string())?
            .len();
        for index in start..start + seed.items {
            append_item(
                &mut core.store,
                &session_id,
                index,
                &seeded_item(index - start),
            )
            .map_err(|error| error.to_string())?;
        }
        Ok(())
    }
}

/// The model behind `MORGAN_AGENT_PROVIDER=fake`. It echoes the prompt as `You said: …`,
/// streamed slowly enough to press Stop. A prompt's prefix picks another state to draw:
///
/// | prefix       | what happens                                                            |
/// |--------------|-------------------------------------------------------------------------|
/// | `fail:`      | the run pauses with a usage-limit error before the request              |
/// | `signedout:` | the run fails as signed out before the request                          |
/// | `offline:`   | the request cannot reach the model (retryable), after every retry       |
/// | `budget:`    | echo tool calls that each report 8M tokens, so the default token budget |
/// |              | (20M) pauses the run after three requests                               |
/// | `drop:`      | the reply starts streaming, then the connection drops                   |
/// | `slow:`      | a long reply over about four seconds, to queue a message and press Stop |
/// | `long:`      | a very long reply with paragraphs and one unbroken 400-character word  |
/// | `tool:`      | a reasoning summary, an `echo` tool call, then an answer                |
/// | `edit:`      | `edit: <doc id> <block id> [n]`: `doc.read`, then `n` (default 3)       |
/// |              | `doc.patch` calls appending to the block, about 300 ms apart            |
///
/// The tools are `echo` and the shared registry run as the session, as a real run gets them.
/// A retry (no prompt) answers "Picking up where we left off." Retries of a refused request wait
/// [`FAKE_RETRY_DELAYS`], so a check does not wait the real backoff.
pub(crate) struct FakeDriver;

const FAKE_RETRY_DELAYS: [Duration; 2] = [Duration::from_millis(200), Duration::from_millis(400)];

fn failure(kind: ProviderErrorKind, message: &str) -> ProviderError {
    ProviderError {
        kind,
        ..ProviderError::new(message)
    }
}

impl crate::app::runs::RunDriver for FakeDriver {
    fn check(&self) -> Result<(), ProviderError> {
        Ok(())
    }

    fn default_model(&self) -> BoxFuture<'_, Result<String, ProviderError>> {
        Box::pin(async { Ok("fake".to_owned()) })
    }

    fn retry_delays(&self) -> &'static [Duration] {
        &FAKE_RETRY_DELAYS
    }

    fn provider(&self, prompt: Option<&Prompt>) -> Result<Box<dyn Provider + '_>, ProviderError> {
        let text = prompt.map_or("", |prompt| prompt.text.as_str());
        let pace = |provider: ScriptedProvider, ms| -> Box<dyn Provider> {
            Box::new(provider.paced(Duration::from_millis(ms)))
        };
        let say = |reply: &str| {
            ScriptedProvider::new("fake", [Reply::new().text("reply", reply, 4).done()])
        };
        if prompt.is_none() {
            return Ok(pace(say("Picking up where we left off."), 40));
        }
        if text.starts_with("fail:") {
            return Err(failure(
                ProviderErrorKind::UsageLimit,
                "Your ChatGPT plan usage limit was reached.",
            ));
        }
        if text.starts_with("signedout:") {
            return Err(failure(
                ProviderErrorKind::SignedOut,
                "Sign in to ChatGPT again to continue.",
            ));
        }
        if text.starts_with("offline:") {
            let offline = || failure(ProviderErrorKind::Retryable, "Could not reach OpenAI.");
            let refusals = (0..=FAKE_RETRY_DELAYS.len()).map(|_| offline());
            return Ok(Box::new(refusals.fold(
                ScriptedProvider::new("fake", []),
                ScriptedProvider::refusing,
            )));
        }
        if text.starts_with("budget:") {
            return Ok(pace(echo_until_paused(), 40));
        }
        if text.starts_with("drop:") {
            let script = Reply::new()
                .deltas("reply", "I started answering, and then the connection", 4)
                .fail(failure(
                    ProviderErrorKind::StreamInterrupted,
                    "The Responses stream ended before completion.",
                ));
            return Ok(pace(ScriptedProvider::new("fake", [script]), 40));
        }
        if text.starts_with("tool:") {
            let first = Reply::new()
                .reasoning("Checking the board with the echo tool.")
                .tool_call("fake-call", "echo", json!({ "text": text }))
                .done();
            let second = Reply::new()
                .text("reply", "The echo tool answered. Done.", 4)
                .done();
            return Ok(pace(ScriptedProvider::new("fake", [first, second]), 40));
        }
        if let Some(rest) = text.strip_prefix("edit:") {
            return Ok(Box::new(EditingModel::parse(rest)));
        }
        if text.starts_with("long:") {
            let paragraph = "The spring catalogue lists forty new home goods; each card needs a \
                photo, a price and a stock count before the sale opens. ";
            let reply = format!(
                "{}\n\n{}\n\n{}",
                paragraph.repeat(12),
                "x".repeat(400),
                paragraph.repeat(6)
            );
            return Ok(pace(
                ScriptedProvider::new("fake", [Reply::new().text("reply", &reply, 24).done()]),
                10,
            ));
        }
        if text.starts_with("slow:") {
            return Ok(pace(say(&"Still working on it. ".repeat(20)), 40));
        }
        Ok(pace(say(&format!("You said: {text}")), 40))
    }

    fn tools(
        &self,
        store_path: &std::path::Path,
        session: &crate::app::runs::SessionTurn,
    ) -> Box<dyn ToolExecutor + Send> {
        Box::new(FakeTools::new(crate::app::runs::registry_tools(
            store_path, session,
        )))
    }
}

/// The `budget:` model: an `echo` call per request, each reporting 8M tokens, so the default
/// token budget pauses the run after three requests with every call answered.
fn echo_until_paused() -> ScriptedProvider {
    (0..4).fold(ScriptedProvider::new("fake", []), |model, n| {
        model.then(
            Reply::new()
                .tool_call(&format!("budget-call-{n}"), "echo", json!({ "n": n }))
                .usage(7_999_000, 1_000)
                .done(),
        )
    })
}

/// `echo` in front of the registry tools.
struct FakeTools {
    definitions: Vec<ToolDefinition>,
    registry: Box<dyn ToolExecutor + Send>,
}

impl FakeTools {
    fn new(registry: Box<dyn ToolExecutor + Send>) -> Self {
        let mut definitions = vec![ToolDefinition {
            name: "echo".to_owned(),
            description: "Returns its arguments.".to_owned(),
            input_schema: json!({ "type": "object" }),
        }];
        definitions.extend(registry.definitions().iter().map(|tool| ToolDefinition {
            name: tool.name.clone(),
            description: tool.description.clone(),
            input_schema: tool.input_schema.clone(),
        }));
        Self {
            definitions,
            registry,
        }
    }
}

impl ToolExecutor for FakeTools {
    fn definitions(&self) -> &[ToolDefinition] {
        &self.definitions
    }

    fn execute<'a>(&'a mut self, call: &'a ToolCall) -> BoxFuture<'a, ToolOutcome> {
        if call.name == "echo" {
            let echo = json!({ "echo": call.arguments });
            return Box::pin(async move { ToolOutcome::Success(echo) });
        }
        self.registry.execute(call)
    }
}

/// Each `edit:` request waits this long first, so the edits arrive over time while a person
/// types elsewhere in the document.
const EDIT_PACE: Duration = Duration::from_millis(300);

/// The `edit:` model: edits a document the way a real agent does. It calls `doc.read`, then
/// `doc.patch` at the heads the last result returned, appending " (agent n)" to one block,
/// `count` times, then answers. A failed call ends the run with the error.
struct EditingModel {
    doc_id: String,
    block_id: String,
    count: usize,
}

impl EditingModel {
    fn parse(rest: &str) -> Self {
        let mut words = rest.split_whitespace();
        let doc_id = words.next().unwrap_or_default().to_owned();
        let block_id = words.next().unwrap_or_default().to_owned();
        let count = words.next().and_then(|n| n.parse().ok()).unwrap_or(3);
        Self {
            doc_id,
            block_id,
            count,
        }
    }

    /// The next reply, from what this turn has done so far.
    fn next(&self, history: &[&Item]) -> Reply {
        let turn = history
            .iter()
            .rposition(|item| matches!(item, Item::User(_)))
            .map_or(history, |start| &history[start..]);
        let id = format!("edit-{}", history.len());
        let patches = turn
            .iter()
            .filter(|item| {
                matches!(item, Item::Assistant(AssistantItem::ToolCall(call)) if call.name == "doc.patch")
            })
            .count();
        let last = turn.iter().rev().find_map(|item| match item {
            Item::ToolResult { outcome, .. } => Some(outcome),
            _ => None,
        });
        match last {
            None => Reply::new()
                .reasoning("Reading the document before editing it.")
                .tool_call(&id, "doc.read", json!({ "doc_id": self.doc_id })),
            Some(ToolOutcome::Error(error)) => {
                Reply::new().text(&id, &format!("The edit did not go through: {error}"), 8)
            }
            Some(ToolOutcome::Success(_)) if patches >= self.count => {
                Reply::new().text(&id, &format!("Edited the block {patches} times."), 8)
            }
            Some(ToolOutcome::Success(doc)) => {
                let end = doc["blocks"]
                    .as_array()
                    .and_then(|blocks| {
                        blocks
                            .iter()
                            .find(|block| block["id"] == self.block_id.as_str())
                    })
                    .and_then(|block| block["text"].as_str())
                    .map_or(0, |text| text.chars().count());
                Reply::new().tool_call(
                    &id,
                    "doc.patch",
                    json!({
                        "doc_id": self.doc_id,
                        "base_heads": doc["heads"],
                        "ops": [{
                            "op": "replace_text", "block_id": self.block_id,
                            "start": end, "end": end, "text": format!(" (agent {})", patches + 1),
                        }],
                    }),
                )
            }
        }
    }
}

impl Provider for EditingModel {
    fn connection_id(&self) -> &str {
        "fake"
    }

    fn stream<'a>(
        &'a mut self,
        request: ProviderRequest<'a>,
    ) -> BoxFuture<'a, Result<ProviderStream, ProviderError>> {
        let script = self.next(request.history).done();
        Box::pin(async move {
            tokio::time::sleep(EDIT_PACE).await;
            Ok(stream::iter(script).boxed())
        })
    }
}
