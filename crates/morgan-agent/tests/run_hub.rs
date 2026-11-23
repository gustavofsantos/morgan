use futures_util::future::BoxFuture;
use morgan_agent::{
    agent::{
        AgentEvent, AssistantItem, Item, Prompt, ProviderError, ProviderErrorKind, ProviderEvent,
        Reasoning, ReasoningReplay, RunControl, RunError, RunState, SessionUsage, Settings,
        ToolCall, ToolDefinition, ToolExecutor, ToolOutcome,
    },
    events::{ErrorKind, PartialText, RunErrorKind, RunHub, SessionEvent, Subscription},
    scripted::ScriptedProvider,
    session::{create_session, run_session_turn_with_control},
};
use morgan_core::{Store, sessions::SessionState};
use serde_json::json;
use std::sync::Arc;

struct NoTools;
impl ToolExecutor for NoTools {
    fn definitions(&self) -> &[ToolDefinition] {
        &[]
    }
    fn execute<'a>(&'a mut self, _: &'a ToolCall) -> BoxFuture<'a, ToolOutcome> {
        Box::pin(async { ToolOutcome::Success(json!(null)) })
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
        text: "Which napkins are in stock?".into(),
        attachments: vec![],
    }
}

fn delta(text: &str) -> Result<ProviderEvent, ProviderError> {
    Ok(ProviderEvent::TextDelta {
        item_id: "a".into(),
        text: text.into(),
    })
}

fn text_item(text: &str) -> Result<ProviderEvent, ProviderError> {
    Ok(ProviderEvent::Item(AssistantItem::Text {
        item_id: "a".into(),
        text: text.into(),
        cut_off: false,
    }))
}

fn setup() -> (tempfile::TempDir, Store, Store, String, Arc<RunHub>) {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("s.sqlite3");
    let mut store = Store::open(&path).unwrap();
    let id = create_session(&mut store, "t", &settings()).unwrap().id;
    let reader = Store::open(&path).unwrap();
    (dir, store, reader, id, RunHub::new())
}

/// Everything a subscription receives until the hub stops sending.
async fn drain(subscription: &mut Subscription, hub: &Arc<RunHub>, id: &str) -> Vec<SessionEvent> {
    let mut events = Vec::new();
    // The run is over; a final state closes the stream for this test.
    while let Some(event) = subscription.recv().await {
        let last = matches!(event, SessionEvent::State { state } if state != SessionState::Running);
        events.push(event);
        if last {
            break;
        }
    }
    assert_eq!(hub.subscriber_count(id), 1);
    events
}

fn indexes(events: &[SessionEvent]) -> Vec<usize> {
    events
        .iter()
        .filter_map(|event| match event {
            SessionEvent::ItemCompleted { index, .. } => Some(*index),
            _ => None,
        })
        .collect()
}

#[test]
fn the_wire_shape_is_pinned_for_the_ui() {
    let to_json = |event: SessionEvent| serde_json::to_value(event).unwrap();
    assert_eq!(
        to_json(SessionEvent::State {
            state: SessionState::Running
        }),
        json!({"type": "state", "state": "running"})
    );
    assert_eq!(
        to_json(SessionEvent::TextDelta {
            item_id: "a".into(),
            text: "x".into()
        }),
        json!({"type": "text_delta", "item_id": "a", "text": "x"})
    );
    assert_eq!(
        to_json(SessionEvent::ItemCompleted {
            index: 3,
            item: Item::Notice("n".into())
        }),
        json!({"type": "item_completed", "index": 3, "item": {"Notice": "n"}})
    );
    assert_eq!(
        to_json(SessionEvent::ToolFinished {
            call_id: "c".into(),
            succeeded: true
        }),
        json!({"type": "tool_finished", "call_id": "c", "succeeded": true})
    );
    assert_eq!(
        to_json(SessionEvent::Error {
            message: "no".into(),
            kind: Some(ErrorKind::Provider(ProviderErrorKind::UsageLimit))
        }),
        json!({"type": "error", "message": "no", "kind": "usage_limit"})
    );
    assert_eq!(
        to_json(SessionEvent::Snapshot {
            state: SessionState::Stopped,
            items: vec![Item::Notice("n".into())],
            partial: vec![PartialText {
                item_id: "a".into(),
                text: "t".into()
            }],
            queued: vec![Prompt {
                text: "Then draft the copy".into(),
                attachments: vec![]
            }],
            usage: SessionUsage::default(),
        }),
        json!({
            "type": "snapshot", "state": "stopped", "items": [{"Notice": "n"}],
            "partial": [{"item_id": "a", "text": "t"}],
            "queued": [{"text": "Then draft the copy", "attachments": []}],
            "usage": {"input_tokens": 0, "output_tokens": 0, "cached_input_tokens": 0,
                      "reasoning_tokens": 0, "requests": 0}
        })
    );
}

#[test]
fn the_wire_shape_of_budgets_pauses_and_usage_is_pinned_for_the_ui() {
    let to_json = |event: SessionEvent| serde_json::to_value(event).unwrap();
    assert_eq!(
        to_json(SessionEvent::Error {
            message: "budget".into(),
            kind: Some(ErrorKind::Run(RunErrorKind::Budget))
        }),
        json!({"type": "error", "message": "budget", "kind": "budget"})
    );
    assert_eq!(
        to_json(SessionEvent::State {
            state: SessionState::Paused
        }),
        json!({"type": "state", "state": "paused"})
    );
    assert_eq!(
        to_json(SessionEvent::Retrying {
            attempt: 1,
            attempts: 3,
            delay_ms: 2000
        }),
        json!({"type": "retrying", "attempt": 1, "attempts": 3, "delay_ms": 2000})
    );
    assert_eq!(
        to_json(SessionEvent::SessionUsage {
            usage: SessionUsage {
                input_tokens: 1200,
                output_tokens: 80,
                cached_input_tokens: 900,
                reasoning_tokens: 10,
                requests: 2,
            }
        }),
        json!({"type": "session_usage", "usage": {
            "input_tokens": 1200, "output_tokens": 80, "cached_input_tokens": 900,
            "reasoning_tokens": 10, "requests": 2
        }})
    );
}

#[test]
fn agent_errors_become_a_message_and_a_provider_kind() {
    let provider: SessionEvent = AgentEvent::Error(RunError::Provider(ProviderError {
        kind: ProviderErrorKind::SignedOut,
        ..ProviderError::new("signed out")
    }))
    .into();
    assert!(matches!(
        provider,
        SessionEvent::Error { kind: Some(ErrorKind::Provider(ProviderErrorKind::SignedOut)), message } if message == "signed out"
    ));
    assert!(matches!(
        SessionEvent::from(AgentEvent::Error(RunError::TokenLimit(5))),
        SessionEvent::Error {
            kind: Some(ErrorKind::Run(RunErrorKind::Budget)),
            ..
        }
    ));
    assert!(matches!(
        SessionEvent::from(AgentEvent::State(RunState::Paused)),
        SessionEvent::State {
            state: SessionState::Paused
        }
    ));
    let other: SessionEvent = AgentEvent::Error(RunError::IncompleteStream).into();
    assert!(matches!(other, SessionEvent::Error { kind: None, .. }));
    assert!(matches!(
        SessionEvent::from(AgentEvent::State(RunState::Stopped)),
        SessionEvent::State {
            state: SessionState::Stopped
        }
    ));
}

#[tokio::test]
async fn joining_mid_stream_replays_the_partial_text_then_continues_without_repeats() {
    let (_dir, mut store, reader, id, hub) = setup();
    let mut provider = ScriptedProvider::new(
        "c",
        [vec![
            delta("li"),
            delta("nen"),
            delta(" nap"),
            delta("kins"),
            text_item("linen napkins"),
            Ok(ProviderEvent::Completed),
        ]],
    );
    let mut subscription = None;
    let mut deltas = 0;
    let sink_hub = hub.clone();
    let sink_id = id.clone();
    run_session_turn_with_control(
        &mut store,
        &id,
        &mut provider,
        &mut NoTools,
        prompt(),
        &RunControl::new(),
        |event| {
            let joins = matches!(event, AgentEvent::TextDelta { .. }) && {
                deltas += 1;
                deltas == 3
            };
            sink_hub.publish(&sink_id, event);
            if joins {
                subscription = Some(sink_hub.join(&reader, &sink_id).unwrap());
            }
        },
    )
    .await
    .unwrap();

    let mut subscription = subscription.unwrap();
    let SessionEvent::Snapshot {
        state,
        items,
        partial,
        ..
    } = subscription.snapshot.clone()
    else {
        panic!("first event is a snapshot");
    };
    assert_eq!(state, SessionState::Running);
    assert_eq!(items.len(), 1, "only the user message is stored so far");
    assert_eq!(
        partial,
        [PartialText {
            item_id: "a".into(),
            text: "linen nap".into()
        }]
    );
    let events = drain(&mut subscription, &hub, &id).await;
    let mut text = partial[0].text.clone();
    for event in &events {
        if let SessionEvent::TextDelta { text: more, .. } = event {
            text.push_str(more);
        }
    }
    assert_eq!(text, "linen napkins");
    assert_eq!(indexes(&events), [1]);
    assert!(matches!(
        events.last(),
        Some(SessionEvent::State {
            state: SessionState::Completed
        })
    ));
}

#[tokio::test]
async fn an_item_stored_but_not_yet_published_is_delivered_once_with_no_reasoning_bytes() {
    let (_dir, mut store, reader, id, hub) = setup();
    let reasoning = Reasoning {
        summary: Some("Checking stock".into()),
        replay: Some(ReasoningReplay {
            connection_id: "c".into(),
            bytes: vec![9, 9, 9],
        }),
    };
    let mut provider = ScriptedProvider::new(
        "c",
        [vec![
            Ok(ProviderEvent::Item(AssistantItem::Reasoning(reasoning))),
            text_item("done"),
            Ok(ProviderEvent::Completed),
        ]],
    );
    let mut subscription = None;
    let (sink_hub, sink_id) = (hub.clone(), id.clone());
    run_session_turn_with_control(
        &mut store,
        &id,
        &mut provider,
        &mut NoTools,
        prompt(),
        &RunControl::new(),
        |event| {
            // The runner stored the text item (index 2) and has not published it yet.
            if matches!(&event, AgentEvent::ItemCompleted { index: 2, .. }) {
                subscription = Some(sink_hub.join(&reader, &sink_id).unwrap());
            }
            sink_hub.publish(&sink_id, event);
        },
    )
    .await
    .unwrap();

    let mut subscription = subscription.unwrap();
    let SessionEvent::Snapshot { items, .. } = subscription.snapshot.clone() else {
        panic!("first event is a snapshot");
    };
    assert_eq!(items.len(), 3);
    assert!(matches!(
        &items[1],
        Item::Assistant(AssistantItem::Reasoning(Reasoning {
            replay: None,
            summary: Some(_)
        }))
    ));
    let events = drain(&mut subscription, &hub, &id).await;
    assert_eq!(indexes(&events), Vec::<usize>::new());
    assert_eq!(events.len(), 1);
}

#[test]
fn text_that_completed_after_registering_is_not_shown_twice() {
    let (_dir, mut store, reader, id, hub) = setup();
    store
        .append_session_item(
            &id,
            0,
            "assistant_text",
            &serde_json::to_value(Item::Assistant(AssistantItem::Text {
                item_id: "a".into(),
                text: "all".into(),
                cut_off: false,
            }))
            .unwrap(),
        )
        .unwrap();
    hub.publish(
        &id,
        AgentEvent::TextDelta {
            item_id: "a".into(),
            text: "all".into(),
        },
    );
    hub.publish(
        &id,
        AgentEvent::TextDelta {
            item_id: "b".into(),
            text: "Then draft the copy".into(),
        },
    );
    let SessionEvent::Snapshot { partial, .. } = hub.join(&reader, &id).unwrap().snapshot else {
        panic!("first event is a snapshot");
    };
    assert_eq!(
        partial,
        [PartialText {
            item_id: "b".into(),
            text: "Then draft the copy".into()
        }]
    );
}

#[test]
fn a_finished_run_leaves_no_partial_text_and_a_closed_subscriber_is_pruned() {
    let (_dir, _store, reader, id, hub) = setup();
    hub.publish(
        &id,
        AgentEvent::TextDelta {
            item_id: "a".into(),
            text: "x".into(),
        },
    );
    let first = hub.join(&reader, &id).unwrap();
    let second = hub.join(&reader, &id).unwrap();
    assert_eq!(hub.subscriber_count(&id), 2);
    drop(first);
    assert_eq!(hub.subscriber_count(&id), 1);
    hub.publish(&id, AgentEvent::State(RunState::Completed));
    drop(second);
    let SessionEvent::Snapshot { partial, .. } = hub.join(&reader, &id).unwrap().snapshot else {
        panic!("first event is a snapshot");
    };
    assert!(partial.is_empty());
}

#[tokio::test]
async fn every_subscriber_sees_the_same_events_in_order() {
    let (_dir, _store, reader, id, hub) = setup();
    let mut a = hub.join(&reader, &id).unwrap();
    let mut b = hub.join(&reader, &id).unwrap();
    for n in 0..50 {
        hub.publish(
            &id,
            AgentEvent::TextDelta {
                item_id: "a".into(),
                text: n.to_string(),
            },
        );
    }
    hub.publish(&id, AgentEvent::State(RunState::Completed));
    let (left, right) = (drain_two(&mut a).await, drain_two(&mut b).await);
    assert_eq!(left.len(), 51);
    assert!(left == right);
    assert!(matches!(&left[0], SessionEvent::TextDelta { text, .. } if text == "0"));
    assert!(matches!(&left[49], SessionEvent::TextDelta { text, .. } if text == "49"));
}

async fn drain_two(subscription: &mut Subscription) -> Vec<SessionEvent> {
    let mut events = Vec::new();
    while let Some(event) = subscription.recv().await {
        let last = matches!(event, SessionEvent::State { .. });
        events.push(event);
        if last {
            break;
        }
    }
    events
}

#[test]
fn joining_a_session_that_does_not_exist_fails() {
    let (_dir, _store, reader, _id, hub) = setup();
    assert!(hub.join(&reader, "missing").is_err());
}

fn queued_of(hub: &RunHub, reader: &Store, id: &str) -> Vec<String> {
    let SessionEvent::Snapshot { queued, .. } = hub.join(reader, id).unwrap().snapshot else {
        panic!("first event is a snapshot");
    };
    queued.into_iter().map(|prompt| prompt.text).collect()
}

fn queued(text: &str) -> Prompt {
    Prompt {
        text: text.into(),
        attachments: vec![],
    }
}

#[test]
fn queued_follow_ups_reach_a_late_joiner_until_they_start_or_are_cancelled() {
    let (_dir, _store, reader, id, hub) = setup();
    hub.publish(
        &id,
        AgentEvent::FollowUpQueued {
            prompt: queued("Price the aprons"),
        },
    );
    hub.publish(
        &id,
        AgentEvent::FollowUpQueued {
            prompt: queued("Photograph the bowls"),
        },
    );
    assert_eq!(
        queued_of(&hub, &reader, &id),
        ["Price the aprons", "Photograph the bowls"]
    );

    hub.publish(&id, AgentEvent::FollowUpStarted);
    assert_eq!(queued_of(&hub, &reader, &id), ["Photograph the bowls"]);

    hub.publish(
        &id,
        AgentEvent::FollowUpCancelled {
            prompt: queued("Photograph the bowls"),
        },
    );
    assert!(queued_of(&hub, &reader, &id).is_empty());
}

#[test]
fn queued_follow_up_events_have_a_stable_json_shape() {
    assert_eq!(
        serde_json::to_value(SessionEvent::FollowUpQueued {
            prompt: queued("q")
        })
        .unwrap(),
        json!({"type": "follow_up_queued", "prompt": {"text": "q", "attachments": []}})
    );
    assert_eq!(
        serde_json::to_value(SessionEvent::FollowUpStarted).unwrap(),
        json!({"type": "follow_up_started"})
    );
}
