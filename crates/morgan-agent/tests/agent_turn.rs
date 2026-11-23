use futures_util::future::BoxFuture;
use morgan_agent::{
    agent::{
        AgentEvent, AssistantItem, Item, Prompt, ProviderError, ProviderEvent, Reasoning,
        ReasoningReplay, RunError, RunState, Settings, ToolCall, ToolDefinition, ToolExecutor,
        ToolOutcome, Usage, run_turn,
    },
    scripted::ScriptedProvider,
};
use serde_json::json;

struct NumberTool {
    definition: [ToolDefinition; 1],
    arguments: Vec<i64>,
}

impl NumberTool {
    fn new() -> Self {
        Self {
            definition: [ToolDefinition {
                name: "report_stock".into(),
                description: "Report the stock count for a SKU".into(),
                input_schema: json!({
                    "type": "object",
                    "properties": {"number": {"type": "integer"}},
                    "required": ["number"]
                }),
            }],
            arguments: Vec::new(),
        }
    }
}

impl ToolExecutor for NumberTool {
    fn definitions(&self) -> &[ToolDefinition] {
        &self.definition
    }

    fn execute<'a>(&'a mut self, call: &'a ToolCall) -> BoxFuture<'a, ToolOutcome> {
        Box::pin(async move {
            let number = call.arguments["number"].as_i64().unwrap();
            self.arguments.push(number);
            ToolOutcome::Success(json!({"reported": number}))
        })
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

fn prompt() -> Prompt {
    Prompt {
        text: "Report the stock counts.".into(),
        attachments: Vec::new(),
    }
}

fn call(id: &str, name: &str, number: i64) -> ProviderEvent {
    ProviderEvent::Item(AssistantItem::ToolCall(ToolCall {
        id: id.into(),
        name: name.into(),
        arguments: json!({"number": number}),
    }))
}

#[tokio::test]
#[expect(
    clippy::too_many_lines,
    reason = "legacy: over the complexity limit; shrink it, never grow it"
)]
async fn turn_answers_each_call_and_streams_a_final_response_using_full_history() {
    let usage = Usage {
        input_tokens: 12,
        output_tokens: 2,
        cached_input_tokens: None,
        reasoning_tokens: None,
    };
    let mut provider = ScriptedProvider::new(
        "connection-a",
        [
            vec![
                Ok(call("call-1", "report_stock", 7)),
                Ok(call("call-2", "report_stock", 9)),
                Ok(ProviderEvent::Completed),
            ],
            vec![
                Ok(ProviderEvent::TextDelta {
                    item_id: "answer".into(),
                    text: "7".into(),
                }),
                Ok(ProviderEvent::TextDelta {
                    item_id: "answer".into(),
                    text: " and 9".into(),
                }),
                Ok(ProviderEvent::Item(AssistantItem::Text {
                    item_id: "answer".into(),
                    text: "7 and 9".into(),
                    cut_off: false,
                })),
                Ok(ProviderEvent::Usage(usage)),
                Ok(ProviderEvent::Completed),
            ],
        ],
    );
    let mut tools = NumberTool::new();
    let mut history = Vec::new();
    let mut events = Vec::new();
    run_turn(
        &mut provider,
        &mut tools,
        &settings(),
        &mut history,
        prompt(),
        |event| {
            events.push(event);
        },
    )
    .await
    .unwrap();

    assert_eq!(tools.arguments, [7, 9]);
    assert_eq!(provider.requests().len(), 2);
    assert!(provider.requests()[0] == history[..1]);
    assert!(provider.requests()[1] == history[..5]);
    for (index, id, number) in [(3, "call-1", 7), (4, "call-2", 9)] {
        assert!(matches!(&history[index],
            Item::ToolResult { call_id, outcome: ToolOutcome::Success(value) }
                if call_id == id && value["reported"] == number
        ));
        let start = events
            .iter()
            .position(|event| {
                matches!(event,
                    AgentEvent::ToolStarted { call_id } if call_id == id
                )
            })
            .unwrap();
        assert!(
            matches!(&events[start + 1], AgentEvent::ItemCompleted { index: saved, .. } if *saved == index)
        );
        assert!(
            matches!(&events[start + 2], AgentEvent::ToolFinished { call_id, succeeded: true } if call_id == id)
        );
    }
    let deltas: String = events
        .iter()
        .filter_map(|event| match event {
            AgentEvent::TextDelta { item_id, text } if item_id == "answer" => Some(text.as_str()),
            _ => None,
        })
        .collect();
    assert_eq!(deltas, "7 and 9");
    assert!(
        matches!(&history[5], Item::Assistant(AssistantItem::Text { text, .. }) if text == "7 and 9")
    );
    assert!(
        events
            .iter()
            .any(|event| matches!(event, AgentEvent::Usage(value) if *value == usage))
    );
    assert!(matches!(
        events.last(),
        Some(AgentEvent::State(RunState::Completed))
    ));
}

#[tokio::test]
async fn reasoning_replays_only_to_its_connection_and_events_hide_opaque_data() {
    let reasoning = Reasoning {
        summary: Some("Checking the stock.".into()),
        replay: Some(ReasoningReplay {
            connection_id: "connection-a".into(),
            bytes: vec![1, 2, 3],
        }),
    };
    let mut provider = ScriptedProvider::new(
        "connection-a",
        [
            vec![
                Ok(ProviderEvent::Item(AssistantItem::Reasoning(
                    reasoning.clone(),
                ))),
                Ok(call("call-1", "report_stock", 7)),
                Ok(ProviderEvent::Completed),
            ],
            vec![Ok(ProviderEvent::Completed)],
        ],
    );
    let mut tools = NumberTool::new();
    let mut history = Vec::new();
    let mut display_received_summary = false;
    run_turn(
        &mut provider,
        &mut tools,
        &settings(),
        &mut history,
        prompt(),
        |event| {
            if let AgentEvent::ItemCompleted {
                item: Item::Assistant(AssistantItem::Reasoning(item)),
                ..
            } = event
            {
                assert!(item.replay.is_none());
                assert_eq!(item.summary, reasoning.summary);
                display_received_summary = true;
            }
        },
    )
    .await
    .unwrap();
    assert!(display_received_summary);
    assert!(provider.requests()[1].iter().any(|item|
        matches!(item, Item::Assistant(AssistantItem::Reasoning(value)) if value == &reasoning)));
    let mut switched = ScriptedProvider::new("connection-b", [vec![Ok(ProviderEvent::Completed)]]);
    run_turn(
        &mut switched,
        &mut tools,
        &settings(),
        &mut history,
        prompt(),
        |_| {},
    )
    .await
    .unwrap();

    assert_eq!(switched.requests()[0].len(), history.len() - 1);
    assert!(
        switched.requests()[0]
            .iter()
            .all(|item| !matches!(item, Item::Assistant(AssistantItem::Reasoning(_))))
    );
    assert!(
        history
            .iter()
            .any(|item| matches!(item, Item::Assistant(AssistantItem::Reasoning(_))))
    );
}

#[tokio::test]
async fn incomplete_or_invalid_provider_output_never_dispatches_tools() {
    let upstream_error = ProviderError::new("Provider unavailable.");
    for (script, expected) in [
        (
            vec![Ok(call("call-1", "report_stock", 7))],
            RunError::IncompleteStream,
        ),
        (
            vec![
                Ok(call("call-1", "report_stock", 7)),
                Err(upstream_error.clone()),
            ],
            RunError::Provider(upstream_error),
        ),
        (
            vec![
                Ok(call("call-1", "report_stock", 7)),
                Ok(call("call-1", "report_stock", 9)),
                Ok(ProviderEvent::Completed),
            ],
            RunError::InvalidToolCallId,
        ),
    ] {
        let mut provider = ScriptedProvider::new("connection-a", [script]);
        let mut tools = NumberTool::new();
        let mut history = Vec::new();
        let mut events = Vec::new();
        let error = run_turn(
            &mut provider,
            &mut tools,
            &settings(),
            &mut history,
            prompt(),
            |event| {
                events.push(event);
            },
        )
        .await
        .unwrap_err();
        assert_eq!(error, expected);
        assert!(tools.arguments.is_empty());
        assert_eq!(history.len(), 3);
        assert!(matches!(events.as_slice(), [
            AgentEvent::State(RunState::Running),
            AgentEvent::ItemCompleted { index: 0, .. },
            AgentEvent::ItemCompleted { index: 1, .. },
            AgentEvent::ItemCompleted { index: 2, .. },
            AgentEvent::Error(observed),
            AgentEvent::State(RunState::Failed)
        ] if observed == &error));
    }
}

#[tokio::test]
async fn an_unregistered_tool_gets_an_error_result_without_executing() {
    let mut provider = ScriptedProvider::new(
        "connection-a",
        [
            vec![
                Ok(call("call-1", "unavailable", 7)),
                Ok(ProviderEvent::Completed),
            ],
            vec![Ok(ProviderEvent::Completed)],
        ],
    );
    let mut tools = NumberTool::new();
    run_turn(
        &mut provider,
        &mut tools,
        &settings(),
        &mut Vec::new(),
        prompt(),
        |_| {},
    )
    .await
    .unwrap();

    assert!(tools.arguments.is_empty());
    assert!(matches!(provider.requests()[1].last(),
        Some(Item::ToolResult { call_id, outcome: ToolOutcome::Error(_) }) if call_id == "call-1"));
}
