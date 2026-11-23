use futures_util::future::BoxFuture;
use morgan_agent::{
    agent::{
        AgentEvent, AssistantItem, Item, Prompt, ProviderEvent, Reasoning, ReasoningReplay,
        RunControl, RunError, RunState, Settings, ToolCall, ToolDefinition, ToolExecutor,
        ToolOutcome,
    },
    scripted::ScriptedProvider,
    session::{create_session, load_transcript, run_session_turn, run_session_turn_with_control},
};
use morgan_core::{Store, sessions::SessionState};
use serde_json::json;

struct Tool {
    definitions: Vec<ToolDefinition>,
    hang: bool,
    executed: Vec<String>,
}
impl ToolExecutor for Tool {
    fn definitions(&self) -> &[ToolDefinition] {
        &self.definitions
    }
    fn execute<'a>(&'a mut self, call: &'a ToolCall) -> BoxFuture<'a, ToolOutcome> {
        self.executed.push(call.id.clone());
        let hang = self.hang;
        Box::pin(async move {
            if hang {
                std::future::pending::<()>().await;
            }
            ToolOutcome::Success(json!("done"))
        })
    }
}
fn tool(hang: bool) -> Tool {
    Tool {
        definitions: vec![ToolDefinition {
            name: "check_stock".into(),
            description: "Check stock for a SKU".into(),
            input_schema: json!({}),
        }],
        hang,
        executed: vec![],
    }
}
fn settings() -> Settings {
    Settings {
        model: "scripted".into(),
        instructions: None,
        reasoning_effort: None,
        budget: Default::default(),
    }
}
fn prompt(text: &str) -> Prompt {
    Prompt {
        text: text.into(),
        attachments: vec![],
    }
}
fn call(id: &str) -> ProviderEvent {
    ProviderEvent::Item(AssistantItem::ToolCall(ToolCall {
        id: id.into(),
        name: "check_stock".into(),
        arguments: json!({}),
    }))
}
fn reasoning() -> ProviderEvent {
    ProviderEvent::Item(AssistantItem::Reasoning(Reasoning {
        summary: None,
        replay: Some(ReasoningReplay {
            connection_id: "c".into(),
            bytes: vec![1],
        }),
    }))
}
fn answer() -> Vec<Result<ProviderEvent, morgan_agent::agent::ProviderError>> {
    vec![
        Ok(ProviderEvent::Item(AssistantItem::Text {
            item_id: "a".into(),
            text: "ok".into(),
            cut_off: false,
        })),
        Ok(ProviderEvent::Completed),
    ]
}

fn setup() -> (tempfile::TempDir, Store, String) {
    let dir = tempfile::tempdir().unwrap();
    let mut store = Store::open(&dir.path().join("s.sqlite")).unwrap();
    let id = create_session(&mut store, "t", &settings()).unwrap().id;
    (dir, store, id)
}

fn assert_no_dangling_calls(items: &[Item]) {
    for item in items {
        if let Item::Assistant(AssistantItem::ToolCall(call)) = item {
            assert!(
                items.iter().any(|other| matches!(
                    other,
                    Item::ToolResult { call_id, .. } if *call_id == call.id
                )),
                "unanswered call {}",
                call.id
            );
        }
    }
}

fn interrupted(items: &[Item], id: &str) -> bool {
    items.iter().any(|item| {
        matches!(
            item,
            Item::ToolResult { call_id, outcome: ToolOutcome::Error(message) }
                if call_id == id && message == "Tool call interrupted."
        )
    })
}

/// Resumes the stopped session and checks the provider sees a replayable history.
async fn resume(store: &mut Store, id: &str) -> Vec<Item> {
    let mut provider = ScriptedProvider::new("c", [answer()]);
    let mut states = vec![];
    run_session_turn(
        store,
        id,
        &mut provider,
        &mut tool(false),
        prompt("Carry on with the napkins"),
        |e| {
            if let AgentEvent::State(state) = e {
                states.push(state);
            }
        },
    )
    .await
    .unwrap();
    assert_eq!(states, [RunState::Running, RunState::Completed]);
    let request = provider.requests().last().unwrap().clone();
    assert_no_dangling_calls(&request);
    assert!(matches!(request.last(), Some(Item::User(p)) if p.text == "Carry on with the napkins"));
    assert_eq!(store.session(id).unwrap().state, SessionState::Completed);
    request
}

#[tokio::test]
async fn stop_during_text_keeps_the_partial_text_as_cut_off_and_resumes() {
    let (_dir, mut store, id) = setup();
    let mut provider = ScriptedProvider::new(
        "c",
        [vec![
            Ok(reasoning()),
            Ok(ProviderEvent::TextDelta {
                item_id: "a".into(),
                text: "Lin".into(),
            }),
        ]],
    )
    .hanging();
    let control = RunControl::new();
    let mut events = vec![];
    let result = run_session_turn_with_control(
        &mut store,
        &id,
        &mut provider,
        &mut tool(false),
        prompt("Check stock for the linen napkins"),
        &control,
        |event| {
            if matches!(event, AgentEvent::TextDelta { .. }) {
                control.stop();
            }
            events.push(event);
        },
    )
    .await;
    assert_eq!(result, Err(RunError::Stopped));
    assert!(!events.iter().any(|e| matches!(e, AgentEvent::Error(_))));
    assert!(matches!(
        events.last(),
        Some(AgentEvent::State(RunState::Stopped))
    ));
    assert_eq!(store.session(&id).unwrap().state, SessionState::Stopped);
    let stored = load_transcript(&store, &id).unwrap();
    assert!(stored.iter().any(|i| matches!(
        i,
        Item::Assistant(AssistantItem::Text { text, item_id, cut_off: true })
            if text == "Lin" && item_id == "a"
    )));
    let request = resume(&mut store, &id).await;
    // The next request tells the model what it already said.
    assert!(request.iter().any(|i| matches!(
        i,
        Item::Assistant(AssistantItem::Text { text, cut_off: true, .. }) if text == "Lin"
    )));
}

#[tokio::test]
async fn stop_during_a_tool_call_cancels_the_tool_and_answers_the_call() {
    let (_dir, mut store, id) = setup();
    let mut provider =
        ScriptedProvider::new("c", [vec![Ok(call("one")), Ok(ProviderEvent::Completed)]]);
    let control = RunControl::new();
    control.enqueue(prompt("Then price them"));
    let mut cancelled = vec![];
    let result = run_session_turn_with_control(
        &mut store,
        &id,
        &mut provider,
        &mut tool(true),
        prompt("Check stock for the linen napkins"),
        &control,
        |event| match event {
            AgentEvent::ToolStarted { .. } => control.stop(),
            AgentEvent::FollowUpCancelled { prompt } => cancelled.push(prompt.text),
            _ => {}
        },
    )
    .await;
    assert_eq!(result, Err(RunError::Stopped));
    assert_eq!(cancelled, ["Then price them"]);
    assert!(control.next_follow_up().is_none());
    assert_eq!(store.session(&id).unwrap().state, SessionState::Stopped);
    let stored = load_transcript(&store, &id).unwrap();
    assert!(interrupted(&stored, "one"));
    resume(&mut store, &id).await;
}

#[tokio::test]
async fn stop_between_parallel_calls_skips_the_second() {
    let (_dir, mut store, id) = setup();
    let mut provider = ScriptedProvider::new(
        "c",
        [vec![
            Ok(call("one")),
            Ok(call("two")),
            Ok(ProviderEvent::Completed),
        ]],
    );
    let control = RunControl::new();
    let mut executor = tool(false);
    let result = run_session_turn_with_control(
        &mut store,
        &id,
        &mut provider,
        &mut executor,
        prompt("Check stock for the linen napkins"),
        &control,
        |event| {
            if matches!(event, AgentEvent::ToolFinished { .. }) {
                control.stop();
            }
        },
    )
    .await;
    assert_eq!(result, Err(RunError::Stopped));
    assert_eq!(executor.executed, ["one"]);
    let stored = load_transcript(&store, &id).unwrap();
    assert!(!interrupted(&stored, "one"));
    assert!(interrupted(&stored, "two"));
    assert_no_dangling_calls(&stored);
    resume(&mut store, &id).await;
}
