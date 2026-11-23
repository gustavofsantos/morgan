use futures_util::future::BoxFuture;
use morgan_agent::{
    agent::{
        AgentEvent, AssistantItem, Item, Prompt, ProviderEvent, Reasoning, ReasoningReplay,
        RunError, RunState, Settings, ToolCall, ToolDefinition, ToolExecutor, ToolOutcome,
    },
    scripted::ScriptedProvider,
    session::{create_session, load_transcript, run_session_turn},
};
use morgan_core::{Store, sessions::SessionState};
use serde_json::json;
use std::sync::{Arc, Mutex};

struct Tool {
    definitions: Vec<ToolDefinition>,
    calls: usize,
}
impl ToolExecutor for Tool {
    fn definitions(&self) -> &[ToolDefinition] {
        &self.definitions
    }
    fn execute<'a>(&'a mut self, _: &'a ToolCall) -> BoxFuture<'a, ToolOutcome> {
        self.calls += 1;
        Box::pin(async { ToolOutcome::Success(json!({"secret": "tool private result"})) })
    }
}
fn tools() -> Tool {
    Tool {
        definitions: vec![ToolDefinition {
            name: "check_stock".into(),
            description: "Check stock for a SKU".into(),
            input_schema: json!({}),
        }],
        calls: 0,
    }
}
fn settings() -> Settings {
    Settings {
        model: "scripted".into(),
        instructions: Some("private instructions".into()),
        reasoning_effort: None,
        budget: Default::default(),
    }
}
fn prompt() -> Prompt {
    Prompt {
        text: "private user message".into(),
        attachments: vec![],
    }
}

#[derive(Clone)]
struct Capture(Arc<Mutex<Vec<u8>>>);
impl<'a> tracing_subscriber::fmt::MakeWriter<'a> for Capture {
    type Writer = Capture;
    fn make_writer(&'a self) -> Self::Writer {
        self.clone()
    }
}
impl std::io::Write for Capture {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(buf);
        Ok(buf.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

#[tokio::test]
#[expect(
    clippy::too_many_lines,
    reason = "legacy: over the complexity limit; shrink it, never grow it"
)]
async fn completed_items_are_durable_before_events_and_replay_after_restart_without_text_in_telemetry()
 {
    let capture = Capture(Arc::new(Mutex::new(Vec::new())));
    let subscriber = tracing_subscriber::fmt()
        .with_ansi(false)
        .with_max_level(tracing::Level::TRACE)
        .with_span_events(tracing_subscriber::fmt::format::FmtSpan::CLOSE)
        .with_writer(capture.clone())
        .finish();
    tracing::subscriber::set_global_default(subscriber).unwrap();
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("store.sqlite");
    let mut store = Store::open(&path).unwrap();
    let session = create_session(&mut store, "private title", &settings()).unwrap();
    let observer = Store::open(&path).unwrap();
    let reasoning = Reasoning {
        summary: Some("private reasoning".into()),
        replay: Some(ReasoningReplay {
            connection_id: "connection".into(),
            bytes: vec![1, 2, 3],
        }),
    };
    let mut provider = ScriptedProvider::new(
        "connection",
        [
            vec![
                Ok(ProviderEvent::Item(AssistantItem::Reasoning(
                    reasoning.clone(),
                ))),
                Ok(ProviderEvent::Item(AssistantItem::ToolCall(ToolCall {
                    id: "call".into(),
                    name: "check_stock".into(),
                    arguments: json!({"secret": "private arguments"}),
                }))),
                Ok(ProviderEvent::Completed),
            ],
            vec![
                Ok(ProviderEvent::TextDelta {
                    item_id: "answer".into(),
                    text: "private delta".into(),
                }),
                Ok(ProviderEvent::Item(AssistantItem::Text {
                    item_id: "answer".into(),
                    text: "private answer".into(),
                    cut_off: false,
                })),
                Ok(ProviderEvent::Completed),
            ],
        ],
    );
    let mut tool = tools();
    let mut saw_delta = false;
    run_session_turn(
        &mut store,
        &session.id,
        &mut provider,
        &mut tool,
        prompt(),
        |event| match event {
            AgentEvent::ItemCompleted { index, .. } => assert_eq!(
                observer.session_items(&session.id).unwrap().len(),
                index + 1
            ),
            AgentEvent::TextDelta { .. } => {
                saw_delta = true;
                assert_eq!(observer.session_items(&session.id).unwrap().len(), 4);
            }
            AgentEvent::State(RunState::Completed) => assert_eq!(
                observer.session(&session.id).unwrap().state,
                SessionState::Completed
            ),
            _ => {}
        },
    )
    .await
    .unwrap();
    assert!(saw_delta);
    assert_eq!(tool.calls, 1);
    drop(store);
    let mut reopened = Store::open(&path).unwrap();
    let transcript = load_transcript(&reopened, &session.id).unwrap();
    assert_eq!(transcript.len(), 5);
    assert!(
        matches!(&transcript[1], Item::Assistant(AssistantItem::Reasoning(value)) if value == &reasoning)
    );
    let mut next = ScriptedProvider::new("connection", [vec![Ok(ProviderEvent::Completed)]]);
    run_session_turn(
        &mut reopened,
        &session.id,
        &mut next,
        &mut tool,
        prompt(),
        |_| {},
    )
    .await
    .unwrap();
    assert!(next.requests()[0][..5] == transcript);
    let log = String::from_utf8(capture.0.lock().unwrap().clone()).unwrap();
    assert!(log.contains("agent.run"));
    for secret in [
        "private title",
        "private instructions",
        "private user message",
        "private reasoning",
        "private arguments",
        "tool private result",
        "private delta",
        "private answer",
    ] {
        assert!(!log.contains(secret));
    }
}

#[tokio::test]
async fn a_stale_writer_fails_before_the_completed_item_is_emitted_or_tools_run() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("store.sqlite");
    let mut store = Store::open(&path).unwrap();
    let session = create_session(&mut store, "session", &settings()).unwrap();
    let mut other = Store::open(&path).unwrap();
    let mut provider = ScriptedProvider::new(
        "connection",
        [vec![
            Ok(ProviderEvent::TextDelta {
                item_id: "answer".into(),
                text: "transient".into(),
            }),
            Ok(ProviderEvent::Item(AssistantItem::ToolCall(ToolCall {
                id: "call".into(),
                name: "check_stock".into(),
                arguments: json!({}),
            }))),
            Ok(ProviderEvent::Completed),
        ]],
    );
    let mut tool = tools();
    let mut completed = 0;
    let result = run_session_turn(
        &mut store,
        &session.id,
        &mut provider,
        &mut tool,
        prompt(),
        |event| match event {
            AgentEvent::ItemCompleted { .. } => completed += 1,
            AgentEvent::TextDelta { .. } => other
                .append_session_item(&session.id, 1, "notice", &json!({"Notice": "other writer"}))
                .unwrap(),
            _ => {}
        },
    )
    .await;
    assert_eq!(result, Err(RunError::Storage));
    assert_eq!(completed, 1);
    assert_eq!(tool.calls, 0);
    assert_eq!(
        store.session(&session.id).unwrap().state,
        SessionState::Failed
    );
}

#[tokio::test]
async fn completed_calls_survive_an_interrupted_stream_with_an_interrupted_result() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("store.sqlite");
    let mut store = Store::open(&path).unwrap();
    let session = create_session(&mut store, "session", &settings()).unwrap();
    let observer = Store::open(&path).unwrap();
    let mut provider = ScriptedProvider::new(
        "connection",
        [vec![
            Ok(ProviderEvent::Item(AssistantItem::ToolCall(ToolCall {
                id: "interrupted".into(),
                name: "check_stock".into(),
                arguments: json!({}),
            }))),
            Ok(ProviderEvent::TextDelta {
                item_id: "partial".into(),
                text: "unfinished".into(),
            }),
        ]],
    );
    let mut tool = tools();
    let result = run_session_turn(
        &mut store,
        &session.id,
        &mut provider,
        &mut tool,
        prompt(),
        |event| {
            if matches!(event, AgentEvent::TextDelta { .. }) {
                assert_eq!(observer.session_items(&session.id).unwrap().len(), 2);
            }
        },
    )
    .await;
    assert_eq!(result, Err(RunError::IncompleteStream));
    assert_eq!(tool.calls, 0);
    drop(store);
    let mut reopened = Store::open(&path).unwrap();
    assert_eq!(load_transcript(&reopened, &session.id).unwrap().len(), 4);
    let mut next = ScriptedProvider::new("connection", [vec![Ok(ProviderEvent::Completed)]]);
    run_session_turn(
        &mut reopened,
        &session.id,
        &mut next,
        &mut tool,
        prompt(),
        |_| {},
    )
    .await
    .unwrap();
    assert!(next.requests()[0].iter().any(|item| matches!(
        item,
        Item::ToolResult { call_id, outcome: ToolOutcome::Error(message) }
            if call_id == "interrupted" && message == "Tool call interrupted."
    )));
    assert_eq!(load_transcript(&reopened, &session.id).unwrap().len(), 5);
}

#[tokio::test]
async fn restart_repairs_a_call_left_unanswered_by_a_crash_before_the_next_prompt() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = Store::open(&dir.path().join("store.sqlite")).unwrap();
    let session = create_session(&mut store, "session", &settings()).unwrap();
    let call = Item::Assistant(AssistantItem::ToolCall(ToolCall {
        id: "crashed".into(),
        name: "check_stock".into(),
        arguments: json!({}),
    }));
    store
        .append_session_item(
            &session.id,
            0,
            "tool_call",
            &serde_json::to_value(call).unwrap(),
        )
        .unwrap();
    let mut provider = ScriptedProvider::new("connection", [vec![Ok(ProviderEvent::Completed)]]);
    run_session_turn(
        &mut store,
        &session.id,
        &mut provider,
        &mut tools(),
        prompt(),
        |_| {},
    )
    .await
    .unwrap();
    assert!(
        matches!(&provider.requests()[0][1], Item::ToolResult { call_id, outcome: ToolOutcome::Error(_) } if call_id == "crashed")
    );
    assert!(matches!(&provider.requests()[0][2], Item::User(_)));
}

#[tokio::test]
async fn a_prompt_that_never_reached_a_run_is_kept_and_a_retry_answers_it() {
    use morgan_agent::{
        agent::{ProviderError, ProviderErrorKind},
        scripted::Reply,
        session::record_failed_prompt,
        tools::NoTools,
    };
    let dir = tempfile::tempdir().unwrap();
    let mut store = Store::open(&dir.path().join("store.sqlite")).unwrap();
    let id = create_session(&mut store, "s", &settings()).unwrap().id;
    let mut events = Vec::new();
    let error = RunError::Provider(ProviderError {
        kind: ProviderErrorKind::SignedOut,
        ..ProviderError::new("Sign in again.")
    });
    record_failed_prompt(&mut store, &id, prompt(), error, |event| events.push(event)).unwrap();
    assert!(matches!(
        &events[..],
        [
            AgentEvent::State(RunState::Running),
            AgentEvent::ItemCompleted {
                index: 0,
                item: Item::User(_)
            },
            AgentEvent::Error(RunError::Provider(ProviderError {
                kind: ProviderErrorKind::SignedOut,
                ..
            })),
            AgentEvent::State(RunState::Failed),
        ]
    ));
    assert_eq!(store.session(&id).unwrap().state, SessionState::Failed);
    assert_eq!(load_transcript(&store, &id).unwrap().len(), 1);

    // Signed in again: a retry runs on the stored message, with nothing new appended first.
    let mut provider = ScriptedProvider::new("c", [Reply::new().text("m", "Hello.", 3).done()]);
    run_session_turn(&mut store, &id, &mut provider, &mut NoTools, None, |_| {})
        .await
        .unwrap();
    let stored = load_transcript(&store, &id).unwrap();
    assert!(matches!(
        &stored[..],
        [Item::User(_), Item::Assistant(AssistantItem::Text { .. })]
    ));
    assert_eq!(provider.requests()[0].len(), 1);
    assert_eq!(store.session(&id).unwrap().state, SessionState::Completed);
}

#[tokio::test]
async fn a_retry_of_an_empty_session_fails_and_says_so() {
    use morgan_agent::tools::NoTools;
    let dir = tempfile::tempdir().unwrap();
    let mut store = Store::open(&dir.path().join("store.sqlite")).unwrap();
    let id = create_session(&mut store, "s", &settings()).unwrap().id;
    let mut provider = ScriptedProvider::new("c", []);
    let result = run_session_turn(&mut store, &id, &mut provider, &mut NoTools, None, |_| {}).await;
    assert_eq!(result, Err(RunError::NothingToAnswer));
    assert_eq!(store.session(&id).unwrap().state, SessionState::Failed);
    assert!(provider.requests().is_empty());
}

#[tokio::test]
async fn a_failed_prompt_after_a_crash_closes_the_open_call_before_the_message() {
    use morgan_agent::{
        agent::{ProviderError, ProviderErrorKind},
        session::{append_item, record_failed_prompt},
    };
    let dir = tempfile::tempdir().unwrap();
    let mut store = Store::open(&dir.path().join("store.sqlite")).unwrap();
    let id = create_session(&mut store, "s", &settings()).unwrap().id;
    // A crash left a call with no result.
    let crashed = [
        Item::User(prompt()),
        Item::Assistant(AssistantItem::ToolCall(ToolCall {
            id: "open".into(),
            name: "check_stock".into(),
            arguments: json!({}),
        })),
    ];
    for (index, item) in crashed.iter().enumerate() {
        append_item(&mut store, &id, index, item).unwrap();
    }
    let error = RunError::Provider(ProviderError {
        kind: ProviderErrorKind::SignedOut,
        ..ProviderError::new("Sign in again.")
    });
    record_failed_prompt(&mut store, &id, prompt(), error, |_| {}).unwrap();
    let kinds: Vec<&str> = load_transcript(&store, &id)
        .unwrap()
        .iter()
        .map(Item::kind)
        .collect();
    assert_eq!(kinds, vec!["user", "tool_call", "tool_result", "user"]);
}
