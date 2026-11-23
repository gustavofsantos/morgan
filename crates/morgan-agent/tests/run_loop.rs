//! The agent loop's contract, scenario by scenario, plus a randomized check of the invariants every
//! run keeps (see `run.rs`). Scripts come from `scripted::Reply`, tools from `tools::ToolSet`.

use std::sync::{Arc, Mutex};

use morgan_agent::{
    agent::{
        AgentEvent, AssistantItem, Item, Prompt, ProviderError, ProviderErrorKind, Reasoning,
        ReasoningReplay, RunControl, RunError, RunState, Settings, ToolDefinition, ToolOutcome,
    },
    run::{
        INTERRUPTED, INVALID_ARGUMENTS, RequestView, Run, TOOL_PANICKED, UNAVAILABLE, replayable,
    },
    scripted::{Reply, Script, ScriptedProvider},
    tools::{NoTools, ToolSet},
};
use serde_json::{Value, json};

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
        attachments: Vec::new(),
    }
}

fn definition(name: &str) -> ToolDefinition {
    ToolDefinition {
        name: name.into(),
        description: format!("{name} tool"),
        input_schema: json!({"type": "object"}),
    }
}

/// An `echo` tool that records the arguments it ran with.
fn echo(calls: &Arc<Mutex<Vec<Value>>>) -> ToolSet {
    let calls = Arc::clone(calls);
    ToolSet::new().with(definition("echo"), move |arguments| {
        calls.lock().unwrap().push(arguments.clone());
        Box::pin(async move { ToolOutcome::Success(json!({"echo": arguments})) })
    })
}

fn failure(kind: ProviderErrorKind) -> ProviderError {
    ProviderError {
        kind,
        ..ProviderError::new("scripted failure")
    }
}

/// Retries without waiting, so a refused request is asked again at once.
const NO_WAIT: [std::time::Duration; 2] = [std::time::Duration::ZERO; 2];

/// What a run did: its result, its events, the history it left and what it persisted.
struct Outcome {
    result: Result<(), RunError>,
    events: Vec<AgentEvent>,
    history: Vec<Item>,
    persisted: Vec<(usize, Item)>,
}

async fn run(
    provider: &mut ScriptedProvider,
    tools: &mut dyn morgan_agent::agent::ToolExecutor,
    history: Vec<Item>,
    prompt: Option<Prompt>,
) -> Outcome {
    let settings = settings();
    let mut history = history;
    let mut events = Vec::new();
    let mut persisted = Vec::new();
    let result = Run::new(provider, tools, &settings)
        .retry_delays(&NO_WAIT)
        .persist(|index, item| {
            persisted.push((index, item.clone()));
            Ok(())
        })
        .turn(&mut history, prompt, |event| events.push(event))
        .await;
    Outcome {
        result,
        events,
        history,
        persisted,
    }
}

fn json_of(items: &[Item]) -> Vec<Value> {
    items
        .iter()
        .map(|item| serde_json::to_value(item).unwrap())
        .collect()
}

fn state(event: &AgentEvent) -> Option<RunState> {
    match event {
        AgentEvent::State(state) => Some(*state),
        _ => None,
    }
}

/// The state a run with `result` ends in.
fn final_state(result: &Result<(), RunError>) -> RunState {
    match result {
        Ok(()) => RunState::Completed,
        Err(RunError::Stopped) => RunState::Stopped,
        Err(error) if error.pauses() => RunState::Paused,
        Err(_) => RunState::Failed,
    }
}

/// The invariants every run keeps, whatever ended it.
#[expect(
    clippy::cognitive_complexity,
    reason = "legacy: over the complexity limit; shrink it, never grow it"
)]
fn assert_invariants(outcome: &Outcome, start_len: usize) {
    let events = &outcome.events;
    // Running first, the final state last, and no other state in between.
    assert_eq!(state(&events[0]), Some(RunState::Running));
    let last = state(events.last().unwrap()).expect("the last event is a state");
    assert_ne!(last, RunState::Running);
    assert_eq!(events.iter().filter_map(state).count(), 2);
    assert_eq!(last, final_state(&outcome.result));
    if matches!(last, RunState::Failed | RunState::Paused) {
        assert!(matches!(events[events.len() - 2], AgentEvent::Error(_)));
    }
    // Every item was persisted at its index before it was emitted, in order, with no gap.
    let emitted: Vec<usize> = events
        .iter()
        .filter_map(|event| match event {
            AgentEvent::ItemCompleted { index, .. } => Some(*index),
            _ => None,
        })
        .collect();
    let expected: Vec<usize> = (start_len..outcome.history.len()).collect();
    assert_eq!(emitted, expected);
    let persisted: Vec<usize> = outcome.persisted.iter().map(|(index, _)| *index).collect();
    assert_eq!(persisted, expected);
    assert_eq!(
        json_of(
            &outcome
                .persisted
                .iter()
                .map(|(_, item)| item.clone())
                .collect::<Vec<_>>()
        ),
        json_of(&outcome.history[start_len..])
    );
    // Every call has exactly one result, after it.
    for (position, item) in outcome.history.iter().enumerate() {
        if let Item::Assistant(AssistantItem::ToolCall(call)) = item {
            let results: Vec<usize> = outcome
                .history
                .iter()
                .enumerate()
                .filter(|(_, item)| {
                    matches!(item, Item::ToolResult { call_id, .. } if *call_id == call.id)
                })
                .map(|(index, _)| index)
                .collect();
            assert_eq!(results.len(), 1, "call {} has one result", call.id);
            assert!(results[0] > position);
        }
    }
    // Every started tool finished, once.
    let started: Vec<&String> = events
        .iter()
        .filter_map(|event| match event {
            AgentEvent::ToolStarted { call_id } => Some(call_id),
            _ => None,
        })
        .collect();
    let finished: Vec<&String> = events
        .iter()
        .filter_map(|event| match event {
            AgentEvent::ToolFinished { call_id, .. } => Some(call_id),
            _ => None,
        })
        .collect();
    assert_eq!(started, finished);
    // No continuation bytes reach an event.
    assert!(events.iter().all(|event| !matches!(
        event,
        AgentEvent::ItemCompleted {
            item: Item::Assistant(AssistantItem::Reasoning(Reasoning {
                replay: Some(_),
                ..
            })),
            ..
        }
    )));
}

#[tokio::test]
async fn a_tool_turn_keeps_every_invariant_and_sends_the_growing_history() {
    let calls = Arc::new(Mutex::new(Vec::new()));
    let mut provider = ScriptedProvider::new(
        "c",
        [
            Reply::new()
                .reasoning("Checking stock")
                .tool_call("a", "echo", json!({"n": 1}))
                .tool_call("b", "echo", json!({"n": 2}))
                .usage(10, 3)
                .done(),
            Reply::new()
                .text("m1", "Mugs: 12 left. ", 3)
                .text("m2", "Bowls: 4 left.", 3)
                .usage(20, 4)
                .done(),
        ],
    );
    let outcome = run(
        &mut provider,
        &mut echo(&calls),
        vec![],
        Some(prompt("Check stock for the summer sale")),
    )
    .await;
    assert!(outcome.result.is_ok());
    assert_invariants(&outcome, 0);
    assert_eq!(
        *calls.lock().unwrap(),
        vec![json!({"n": 1}), json!({"n": 2})]
    );
    // The second request carries the prompt, both calls and both results; reasoning without
    // replay data is never sent.
    let requests = provider.requests();
    assert_eq!(requests.len(), 2);
    assert_eq!(requests[0].len(), 1);
    let kinds: Vec<&str> = requests[1].iter().map(Item::kind).collect();
    assert_eq!(
        kinds,
        vec![
            "user",
            "tool_call",
            "tool_call",
            "tool_result",
            "tool_result"
        ]
    );
    let usage: Vec<u64> = outcome
        .events
        .iter()
        .filter_map(|event| match event {
            AgentEvent::Usage(usage) => Some(usage.input_tokens),
            _ => None,
        })
        .collect();
    assert_eq!(usage, vec![10, 20]);
    assert_eq!(outcome.history.len(), 8);
}

#[tokio::test]
async fn a_retry_continues_the_stored_transcript_without_a_new_message() {
    let stored = vec![Item::User(prompt("Which mugs are low?"))];
    let mut provider = ScriptedProvider::new(
        "c",
        [Reply::new().text("m", "The aprons are priced.", 4).done()],
    );
    let outcome = run(&mut provider, &mut NoTools, stored, None).await;
    assert!(outcome.result.is_ok());
    assert_invariants(&outcome, 1);
    assert_eq!(provider.requests()[0].len(), 1);
    assert_eq!(outcome.history.len(), 2);
}

#[tokio::test]
async fn a_retry_with_nothing_to_answer_is_refused_without_asking_the_model() {
    let mut provider = ScriptedProvider::new("c", [Reply::new().text("m", "x", 1).done()]);
    let outcome = run(&mut provider, &mut NoTools, vec![], None).await;
    assert_eq!(outcome.result, Err(RunError::NothingToAnswer));
    assert_invariants(&outcome, 0);
    assert!(provider.requests().is_empty());
    assert!(outcome.history.is_empty());
}

#[tokio::test]
async fn a_request_that_cannot_open_fails_with_its_kind_and_keeps_the_message() {
    // Refused on the first ask and on each retry.
    let mut provider = ScriptedProvider::new("c", [])
        .refusing(failure(ProviderErrorKind::Retryable))
        .refusing(failure(ProviderErrorKind::Retryable))
        .refusing(failure(ProviderErrorKind::Retryable));
    let outcome = run(
        &mut provider,
        &mut NoTools,
        vec![],
        Some(prompt("Price the aprons")),
    )
    .await;
    assert!(matches!(
        &outcome.result,
        Err(RunError::Provider(error)) if error.kind == ProviderErrorKind::Retryable
    ));
    assert_invariants(&outcome, 0);
    assert!(matches!(outcome.history[..], [Item::User(_)]));

    // The cause is fixed: a retry answers the same message.
    let mut provider = ScriptedProvider::new(
        "c",
        [Reply::new().text("m", "Back to the aprons.", 2).done()],
    );
    let retried = run(&mut provider, &mut NoTools, outcome.history, None).await;
    assert!(retried.result.is_ok());
    assert_invariants(&retried, 1);
}

#[tokio::test]
async fn a_stream_that_fails_or_ends_early_never_runs_its_calls() {
    for script in [
        Reply::new()
            .tool_call("a", "echo", json!({}))
            .fail(failure(ProviderErrorKind::StreamInterrupted)),
        Reply::new().tool_call("a", "echo", json!({})).cut(),
    ] {
        let calls = Arc::new(Mutex::new(Vec::new()));
        let mut provider = ScriptedProvider::new("c", [script]);
        let outcome = run(
            &mut provider,
            &mut echo(&calls),
            vec![],
            Some(prompt("Check stock")),
        )
        .await;
        assert!(outcome.result.is_err());
        assert_invariants(&outcome, 0);
        assert!(calls.lock().unwrap().is_empty());
        assert!(matches!(
            outcome.history.last(),
            Some(Item::ToolResult { outcome: ToolOutcome::Error(message), .. }) if message == INTERRUPTED
        ));
    }
}

#[tokio::test]
async fn a_stream_that_fails_mid_text_keeps_the_text_as_cut_off() {
    let mut provider = ScriptedProvider::new(
        "c",
        [Reply::new()
            .deltas("m", "Back to the", 20)
            .fail(failure(ProviderErrorKind::StreamInterrupted))],
    );
    let outcome = run(
        &mut provider,
        &mut NoTools,
        vec![],
        Some(prompt("Check stock")),
    )
    .await;
    assert!(outcome.result.is_err());
    assert_invariants(&outcome, 0);
    assert!(matches!(
        outcome.history.last(),
        Some(Item::Assistant(AssistantItem::Text { text, cut_off: true, .. })) if text == "Back to the"
    ));
}

#[tokio::test]
async fn bad_calls_become_error_results_the_model_can_read() {
    let calls = Arc::new(Mutex::new(Vec::new()));
    let mut tools = echo(&calls).with(definition("explode"), |_| {
        Box::pin(async { panic!("tool bug") })
    });
    let mut provider = ScriptedProvider::new(
        "c",
        [
            Reply::new()
                .tool_call("a", "missing", json!({}))
                .tool_call("b", "echo", json!("not an object"))
                .tool_call("c", "explode", json!({}))
                .tool_call("d", "echo", json!({"ok": true}))
                .done(),
            Reply::new().text("m", "Checked.", 4).done(),
        ],
    );
    let outcome = run(
        &mut provider,
        &mut tools,
        vec![],
        Some(prompt("Check stock")),
    )
    .await;
    assert!(outcome.result.is_ok());
    assert_invariants(&outcome, 0);
    let results: Vec<Value> = outcome
        .history
        .iter()
        .filter_map(|item| match item {
            Item::ToolResult { outcome, .. } => Some(serde_json::to_value(outcome).unwrap()),
            _ => None,
        })
        .collect();
    assert_eq!(
        results,
        vec![
            json!({"Error": UNAVAILABLE}),
            json!({"Error": INVALID_ARGUMENTS}),
            json!({"Error": TOOL_PANICKED}),
            json!({"Success": {"echo": {"ok": true}}}),
        ]
    );
    // Only the valid call reached the tool.
    assert_eq!(*calls.lock().unwrap(), vec![json!({"ok": true})]);
    let succeeded: Vec<bool> = outcome
        .events
        .iter()
        .filter_map(|event| match event {
            AgentEvent::ToolFinished { succeeded, .. } => Some(*succeeded),
            _ => None,
        })
        .collect();
    assert_eq!(succeeded, vec![false, false, false, true]);
}

#[tokio::test]
async fn a_repeated_or_empty_call_id_fails_the_run_before_any_tool_runs() {
    for (first, second) in [("a", "a"), ("", "b")] {
        let calls = Arc::new(Mutex::new(Vec::new()));
        let mut provider = ScriptedProvider::new(
            "c",
            [Reply::new()
                .tool_call(first, "echo", json!({}))
                .tool_call(second, "echo", json!({}))
                .done()],
        );
        let outcome = run(
            &mut provider,
            &mut echo(&calls),
            vec![],
            Some(prompt("Check stock")),
        )
        .await;
        assert_eq!(outcome.result, Err(RunError::InvalidToolCallId));
        assert_invariants(&outcome, 0);
        assert!(calls.lock().unwrap().is_empty());
    }
}

#[tokio::test]
async fn a_storage_failure_ends_the_run_and_the_item_is_never_shown() {
    let settings = settings();
    let mut provider = ScriptedProvider::new(
        "c",
        [Reply::new()
            .text("m1", "Mugs: 12 left.", 4)
            .text("m2", "Bowls: 4 left.", 4)
            .done()],
    );
    let mut history = Vec::new();
    let mut events = Vec::new();
    let mut writes = 0;
    let result = Run::new(&mut provider, &mut NoTools, &settings)
        .persist(|_, _| {
            writes += 1;
            if writes == 3 {
                Err(RunError::Storage)
            } else {
                Ok(())
            }
        })
        .turn(&mut history, Some(prompt("Check stock")), |event| {
            events.push(event)
        })
        .await;
    assert_eq!(result, Err(RunError::Storage));
    assert_eq!(history.len(), 2);
    assert!(!events.iter().any(|event| matches!(
        event,
        AgentEvent::ItemCompleted { item: Item::Assistant(AssistantItem::Text { text, .. }), .. } if text == "Bowls: 4 left."
    )));
    assert!(matches!(
        events.last(),
        Some(AgentEvent::State(RunState::Failed))
    ));
}

#[tokio::test]
async fn stop_before_the_run_starts_keeps_the_message_and_cancels_the_queue() {
    let settings = settings();
    let control = RunControl::new();
    control.enqueue(prompt("Then the candles"));
    control.stop();
    let mut provider = ScriptedProvider::new("c", [Reply::new().text("m", "x", 1).done()]);
    let mut history = Vec::new();
    let mut events = Vec::new();
    let result = Run::new(&mut provider, &mut NoTools, &settings)
        .control(&control)
        .turn(&mut history, Some(prompt("Price the mugs")), |event| {
            events.push(event)
        })
        .await;
    assert_eq!(result, Err(RunError::Stopped));
    assert!(matches!(history[..], [Item::User(_)]));
    assert!(provider.requests().is_empty());
    assert!(matches!(
        &events[events.len() - 2..],
        [
            AgentEvent::FollowUpCancelled { prompt },
            AgentEvent::State(RunState::Stopped)
        ] if prompt.text == "Then the candles"
    ));
    assert!(control.next_follow_up().is_none());
}

/// Sends only the newest `keep` items, as a compacting view would.
struct Newest {
    keep: usize,
}

impl RequestView for Newest {
    fn select<'h>(
        &self,
        history: &'h [Item],
        connection_id: &str,
    ) -> Vec<std::borrow::Cow<'h, Item>> {
        let all = replayable(history, connection_id);
        all[all.len().saturating_sub(self.keep)..]
            .iter()
            .map(|item| std::borrow::Cow::Borrowed(*item))
            .collect()
    }
}

#[tokio::test]
async fn a_request_view_shapes_what_is_sent_but_never_what_is_stored() {
    let settings = settings();
    let stored: Vec<Item> = (0..6)
        .map(|n| Item::User(prompt(&format!("older question {n}"))))
        .collect();
    let mut history = stored.clone();
    let mut provider = ScriptedProvider::new("c", [Reply::new().text("m", "ok", 2).done()]);
    let view = Newest { keep: 2 };
    Run::new(&mut provider, &mut NoTools, &settings)
        .view(&view)
        .turn(&mut history, Some(prompt("Price the bowls")), |_| {})
        .await
        .unwrap();
    let sent = &provider.requests()[0];
    assert_eq!(sent.len(), 2);
    assert!(matches!(&sent[1], Item::User(prompt) if prompt.text == "Price the bowls"));
    assert_eq!(history.len(), 8);
}

#[test]
fn replayable_drops_notices_lone_reasoning_and_reasoning_from_other_connections() {
    let reasoning = |connection: &str| {
        Item::Assistant(AssistantItem::Reasoning(Reasoning {
            summary: None,
            replay: Some(ReasoningReplay {
                connection_id: connection.into(),
                bytes: b"{}".to_vec(),
            }),
        }))
    };
    let text = || {
        Item::Assistant(AssistantItem::Text {
            text: "t".into(),
            item_id: "m".into(),
            cut_off: false,
        })
    };
    let history = vec![
        Item::User(prompt("q")),
        reasoning("mine"),
        text(),
        reasoning("other"),
        text(),
        Item::Notice("Model changed".into()),
        reasoning("mine"),
    ];
    let kept: Vec<&str> = replayable(&history, "mine")
        .into_iter()
        .map(Item::kind)
        .collect();
    assert_eq!(
        kept,
        vec!["user", "reasoning", "assistant_text", "assistant_text"]
    );
}

#[tokio::test]
async fn tool_set_replaces_a_tool_with_the_same_name_and_refuses_unknown_names() {
    use morgan_agent::agent::{ToolCall, ToolExecutor};
    let mut tools = ToolSet::new()
        .with(definition("a"), |_| {
            Box::pin(async { ToolOutcome::Success(json!(1)) })
        })
        .with(definition("a"), |_| {
            Box::pin(async { ToolOutcome::Success(json!(2)) })
        });
    assert_eq!(tools.definitions().len(), 1);
    let call = |name: &str| ToolCall {
        id: "x".into(),
        name: name.into(),
        arguments: json!({}),
    };
    assert!(matches!(
        tools.execute(&call("a")).await,
        ToolOutcome::Success(value) if value == json!(2)
    ));
    assert!(matches!(
        tools.execute(&call("b")).await,
        ToolOutcome::Error(message) if message == UNAVAILABLE
    ));
    assert!(NoTools.definitions().is_empty());
    assert!(matches!(
        NoTools.execute(&call("a")).await,
        ToolOutcome::Error(message) if message == UNAVAILABLE
    ));
}

/// A tiny deterministic generator, so the randomized check needs no extra dependency and every
/// failure names a seed that reproduces it.
struct Lcg(u64);

impl Lcg {
    fn next(&mut self, bound: u64) -> u64 {
        self.0 = self
            .0
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        (self.0 >> 33) % bound
    }
}

/// A random response: some reasoning, text and calls (some to tools that do not exist), ending in
/// confirmation, a failure or a cut.
fn random_script(rng: &mut Lcg, request: usize, last: bool) -> Script {
    let mut reply = Reply::new();
    for part in 0..rng.next(4) {
        reply = match rng.next(4) {
            0 => reply.reasoning("checking stock"),
            1 => reply.replayable_reasoning("c", b"{\"r\":1}"),
            2 => reply.text(
                &format!("m{request}-{part}"),
                "stock checked",
                1 + rng.next(5) as usize,
            ),
            _ => reply.tool_call(
                &format!("call-{request}-{part}"),
                if rng.next(4) == 0 { "missing" } else { "echo" },
                json!({"part": part}),
            ),
        };
    }
    if last {
        return reply.text("final", "done", 2).done();
    }
    match rng.next(10) {
        0 => reply.fail(failure(ProviderErrorKind::StreamFailed)),
        1 => reply.cut(),
        _ => reply.done(),
    }
}

#[tokio::test]
async fn random_runs_keep_every_invariant() {
    for seed in 0..300_u64 {
        let mut rng = Lcg(seed);
        let requests = 1 + rng.next(5) as usize;
        let scripts: Vec<Script> = (0..requests)
            .map(|request| random_script(&mut rng, request, request + 1 == requests))
            .collect();
        let start: Vec<Item> = (0..rng.next(3))
            .map(|n| Item::User(prompt(&format!("earlier question {n}"))))
            .collect();
        let start_len = start.len();
        let calls = Arc::new(Mutex::new(Vec::new()));
        let mut provider = ScriptedProvider::new("c", scripts);
        let outcome = run(
            &mut provider,
            &mut echo(&calls),
            start,
            Some(prompt("Check stock for the summer sale")),
        )
        .await;
        assert_invariants(&outcome, start_len);
        // A run that ends cleanly asked the model once per response, and every request after the
        // first answered every call the one before it made.
        if outcome.result.is_ok() {
            for request in provider.requests() {
                let calls = request
                    .iter()
                    .filter(|item| matches!(item, Item::Assistant(AssistantItem::ToolCall(_))))
                    .count();
                let results = request
                    .iter()
                    .filter(|item| matches!(item, Item::ToolResult { .. }))
                    .count();
                assert_eq!(calls, results, "seed {seed}");
            }
        }
    }
}

#[tokio::test]
async fn a_run_that_keeps_calling_tools_stops_at_its_turn_limit_and_says_why() {
    let calls = Arc::new(Mutex::new(Vec::new()));
    let call = |id: &str| Reply::new().tool_call(id, "echo", json!({"n": id})).done();
    // The model never stops asking: only the limit ends the run, after exactly two requests.
    let mut provider = ScriptedProvider::new("scripted", [call("c1"), call("c2"), call("c3")]);
    let mut tools = echo(&calls);
    let settings = settings();
    let mut history = Vec::new();
    let mut events = Vec::new();
    let result = Run::new(&mut provider, &mut tools, &settings)
        .max_requests(2)
        .turn(&mut history, Some(prompt("loop")), |event| {
            events.push(event)
        })
        .await;

    assert_eq!(result, Err(RunError::TurnLimit(2)));
    assert_eq!(provider.requests().len(), 2, "no third request");
    assert_eq!(calls.lock().unwrap().len(), 2);
    // Every call has its result, so the next request (after "continue") has nothing dangling.
    let answered = history
        .iter()
        .filter(|item| matches!(item, Item::ToolResult { .. }))
        .count();
    assert_eq!(answered, 2);
    assert!(matches!(
        &events[events.len() - 2],
        AgentEvent::Error(RunError::TurnLimit(2))
    ));
    // A budget pauses the run; the person continues it.
    assert_eq!(state(events.last().unwrap()), Some(RunState::Paused));
    let AgentEvent::Error(error) = &events[events.len() - 2] else {
        unreachable!()
    };
    assert!(error.to_string().contains("2 requests"), "{error}");
}
