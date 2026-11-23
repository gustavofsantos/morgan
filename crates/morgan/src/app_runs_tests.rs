use std::{collections::VecDeque, sync::Mutex, time::Duration};

use morgan_agent::{
    agent::{AssistantItem, ProviderEvent},
    events::Subscription,
    scripted::ScriptedProvider,
};
use serde_json::{Value, json};

use super::*;
use crate::app::{app_state_with, settings};

/// Hands out one scripted provider per run, in order.
struct Scripted(Mutex<VecDeque<ScriptedProvider>>);

impl RunDriver for Scripted {
    fn check(&self) -> Result<(), ProviderError> {
        Ok(())
    }
    fn default_model(&self) -> BoxFuture<'_, Result<String, ProviderError>> {
        Box::pin(async { Ok("scripted".to_owned()) })
    }
    fn provider(&self, _: Option<&Prompt>) -> Result<Box<dyn Provider + '_>, ProviderError> {
        Ok(Box::new(
            self.0
                .lock()
                .unwrap()
                .pop_front()
                .expect("a provider per run"),
        ))
    }
}

fn reply(text: &str) -> ScriptedProvider {
    ScriptedProvider::new(
        "scripted",
        [vec![
            Ok(ProviderEvent::TextDelta {
                item_id: "r".into(),
                text: text.into(),
            }),
            Ok(ProviderEvent::Item(AssistantItem::Text {
                item_id: "r".into(),
                text: text.into(),
                cut_off: false,
            })),
            Ok(ProviderEvent::Completed),
        ]],
    )
    .paced(Duration::from_millis(5))
}

/// Says a word, then waits for ever, as a model that is still thinking.
fn stalled() -> ScriptedProvider {
    ScriptedProvider::new(
        "scripted",
        [vec![Ok(ProviderEvent::TextDelta {
            item_id: "r".into(),
            text: "so".into(),
        })]],
    )
    .hanging()
}

fn setup(driver: impl RunDriver) -> (tempfile::TempDir, AppState, String) {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(&dir.path().join("morgan.sqlite3")).unwrap();
    let env = settings::Env {
        config: Some(dir.path().join("config.toml").into()),
        ..settings::Env::default()
    };
    let state = app_state_with(store, env, Arc::new(driver));
    let id = state
        .create_session("Copy assistant".to_owned())
        .unwrap()
        .id;
    (dir, state, id)
}

fn scripted(providers: impl IntoIterator<Item = ScriptedProvider>) -> Scripted {
    Scripted(Mutex::new(providers.into_iter().collect()))
}

fn runtime() -> tokio::runtime::Runtime {
    tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap()
}

/// Reads events until one matches, with a deadline, and returns every event seen.
async fn until(subscription: &mut Subscription, done: impl Fn(&Value) -> bool) -> Vec<Value> {
    let mut seen = Vec::new();
    tokio::time::timeout(Duration::from_secs(10), async {
        while let Some(event) = subscription.recv().await {
            let json = serde_json::to_value(&event).unwrap();
            let stop = done(&json);
            seen.push(json);
            if stop {
                break;
            }
        }
    })
    .await
    .expect("the expected event arrives");
    seen
}

fn state_is(event: &Value, state: &str) -> bool {
    event["type"] == "state" && event["state"] == state
}

fn types(events: &[Value]) -> Vec<&str> {
    events
        .iter()
        .map(|event| event["type"].as_str().unwrap())
        .collect()
}

#[test]
fn a_message_starts_a_run_that_streams_and_completes() {
    let (_dir, state, id) = setup(scripted([reply("hello")]));
    runtime().block_on(async {
        let mut subscription = state.join_session(&id).unwrap();
        state
            .send_session_message(id.clone(), "  Draft copy for the linen napkins  ".into())
            .unwrap();
        let events = until(&mut subscription, |e| state_is(e, "completed")).await;
        assert!(types(&events).contains(&"text_delta"));
        assert_eq!(
            events.last().unwrap(),
            &json!({"type": "state", "state": "completed"})
        );
    });
    let snapshot = serde_json::to_value(&state.join_session(&id).unwrap().snapshot).unwrap();
    assert_eq!(
        snapshot["items"][0]["User"]["text"],
        "Draft copy for the linen napkins"
    );
}

#[test]
fn a_message_sent_during_a_run_is_queued_then_runs_on_its_own() {
    let (_dir, state, id) = setup(scripted([reply("one"), reply("two")]));
    runtime().block_on(async {
        let mut subscription = state.join_session(&id).unwrap();
        state
            .send_session_message(id.clone(), "first".into())
            .unwrap();
        state
            .send_session_message(id.clone(), "second".into())
            .unwrap();
        let late = serde_json::to_value(&state.join_session(&id).unwrap().snapshot).unwrap();
        assert_eq!(late["queued"][0]["text"], "second");

        let events = until(&mut subscription, |e| state_is(e, "completed")).await;
        assert!(types(&events).contains(&"follow_up_queued"));
        // The second prompt runs next, and only then does the queue empty.
        let events = until(&mut subscription, |e| state_is(e, "completed")).await;
        assert_eq!(types(&events).first(), Some(&"follow_up_started"));
    });
    let snapshot = serde_json::to_value(&state.join_session(&id).unwrap().snapshot).unwrap();
    assert_eq!(snapshot["queued"], json!([]));
    assert_eq!(snapshot["items"].as_array().unwrap().len(), 4);
}

#[test]
fn stop_ends_the_run_cancels_the_queue_and_a_new_message_starts_again() {
    let (_dir, state, id) = setup(scripted([stalled(), reply("again")]));
    runtime().block_on(async {
        let mut subscription = state.join_session(&id).unwrap();
        state
            .send_session_message(id.clone(), "think".into())
            .unwrap();
        until(&mut subscription, |e| e["type"] == "text_delta").await;
        state
            .send_session_message(id.clone(), "later".into())
            .unwrap();
        state.stop_session(id.clone()).unwrap();
        let events = until(&mut subscription, |e| state_is(e, "stopped")).await;
        let cancelled = events
            .iter()
            .find(|e| e["type"] == "follow_up_cancelled")
            .unwrap();
        assert_eq!(cancelled["prompt"]["text"], "later");

        // The run's entry goes away once it ends; wait for it so the next message is not queued.
        for _ in 0..200 {
            if state.runs.active().is_empty() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        state
            .send_session_message(id.clone(), "again".into())
            .unwrap();
        until(&mut subscription, |e| state_is(e, "completed")).await;
    });
}

#[test]
fn a_session_without_a_usable_connection_fails_with_the_reason_on_the_stream() {
    let (_dir, state, id) = setup(Unavailable);
    runtime().block_on(async {
        let mut subscription = state.join_session(&id).unwrap();
        state
            .send_session_message(id.clone(), "Draft copy for the linen napkins".into())
            .unwrap();
        let events = until(&mut subscription, |e| state_is(e, "failed")).await;
        let error = events.iter().find(|e| e["type"] == "error").unwrap();
        assert_eq!(error["kind"], "signed_out");
    });
    let summary = serde_json::to_value(&state.session_summaries(vec![id]).unwrap()[0]).unwrap();
    assert_eq!(summary["state"], "failed");
}

#[test]
fn an_empty_message_or_an_unknown_session_is_refused() {
    let (_dir, state, id) = setup(Unavailable);
    assert!(state.send_session_message(id, "   ".into()).is_err());
    assert!(
        state
            .send_session_message("missing".into(), "Draft copy for the linen napkins".into())
            .is_err()
    );
}

fn state_of(state: &AppState, id: &str) -> String {
    let summary =
        serde_json::to_value(&state.session_summaries(vec![id.to_owned()]).unwrap()[0]).unwrap();
    summary["state"].as_str().unwrap().to_owned()
}

#[test]
fn a_confirmed_quit_stops_the_runs_and_marks_their_sessions_interrupted() {
    let (_dir, state, id) = setup(scripted([stalled()]));
    assert_eq!(state.running_session_count().unwrap(), 0);
    runtime().block_on(async {
        let mut subscription = state.join_session(&id).unwrap();
        state
            .send_session_message(id.clone(), "think".into())
            .unwrap();
        until(&mut subscription, |e| e["type"] == "text_delta").await;
    });
    assert_eq!(state.running_session_count().unwrap(), 1);
    assert_eq!(state.interrupt_runs_for_quit().unwrap(), 1);
    assert_eq!(state.running_session_count().unwrap(), 0);
    assert_eq!(state_of(&state, &id), "interrupted");
}

#[test]
fn a_session_left_running_by_a_crash_is_interrupted_at_launch_and_can_be_resumed() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("morgan.sqlite3");
    let mut store = Store::open(&path).unwrap();
    let mut session = store.create_session("Restock check", serde_json::json!({"model": "scripted", "instructions": null, "reasoning_effort": null})).unwrap();
    session.state = SessionState::Running;
    store.update_session(&session).unwrap();
    let env = settings::Env {
        config: Some(dir.path().join("config.toml").into()),
        ..settings::Env::default()
    };
    let state = app_state_with(store, env, Arc::new(scripted([reply("back")])));
    assert_eq!(state_of(&state, &session.id), "interrupted");
    // Nothing started by itself.
    assert_eq!(state.running_session_count().unwrap(), 0);

    runtime().block_on(async {
        let mut subscription = state.join_session(&session.id).unwrap();
        state
            .send_session_message(session.id.clone(), "Continue.".into())
            .unwrap();
        until(&mut subscription, |e| state_is(e, "completed")).await;
    });
    assert_eq!(state_of(&state, &session.id), "completed");
}

/// Streams one tool call, then waits for ever.
fn calling_a_tool() -> ScriptedProvider {
    ScriptedProvider::new(
        "scripted",
        [vec![Ok(ProviderEvent::Item(AssistantItem::ToolCall(
            morgan_agent::agent::ToolCall {
                id: "c1".into(),
                name: "node_create".into(),
                arguments: json!({}),
            },
        )))]],
    )
    .hanging()
}

#[test]
fn a_quit_closes_the_open_tool_call_with_an_error_result() {
    let (_dir, state, id) = setup(scripted([calling_a_tool()]));
    runtime().block_on(async {
        let mut subscription = state.join_session(&id).unwrap();
        state
            .send_session_message(id.clone(), "build".into())
            .unwrap();
        until(&mut subscription, |e| {
            e["type"] == "item_completed" && e["item"].get("Assistant").is_some()
        })
        .await;
    });
    assert_eq!(state.interrupt_runs_for_quit().unwrap(), 1);
    assert_eq!(state_of(&state, &id), "interrupted");
    let snapshot = serde_json::to_value(&state.join_session(&id).unwrap().snapshot).unwrap();
    let result = snapshot["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|item| item.get("ToolResult").is_some())
        .expect("the call was answered");
    assert_eq!(result["ToolResult"]["call_id"], "c1");
    assert!(result["ToolResult"]["outcome"].get("Error").is_some());
}

/// Signed out until `sign_in`, then hands out scripted providers; offers an `echo` tool.
struct Flaky {
    signed_in: Arc<std::sync::atomic::AtomicBool>,
    providers: Mutex<VecDeque<ScriptedProvider>>,
}

impl RunDriver for Flaky {
    fn check(&self) -> Result<(), ProviderError> {
        if self.signed_in.load(std::sync::atomic::Ordering::SeqCst) {
            Ok(())
        } else {
            Err(ProviderError {
                kind: ProviderErrorKind::SignedOut,
                ..ProviderError::new("Sign in again.")
            })
        }
    }
    fn default_model(&self) -> BoxFuture<'_, Result<String, ProviderError>> {
        Box::pin(async { Ok("scripted".to_owned()) })
    }
    fn provider(&self, _: Option<&Prompt>) -> Result<Box<dyn Provider + '_>, ProviderError> {
        Ok(Box::new(
            self.providers
                .lock()
                .unwrap()
                .pop_front()
                .expect("a provider per run"),
        ))
    }
    fn tools(&self, _: &std::path::Path, _: &super::SessionTurn) -> Box<dyn ToolExecutor + Send> {
        Box::new(morgan_agent::tools::ToolSet::new().with(
            morgan_agent::agent::ToolDefinition {
                name: "echo".into(),
                description: "echo".into(),
                input_schema: json!({"type": "object"}),
            },
            |arguments| {
                Box::pin(async move { morgan_agent::agent::ToolOutcome::Success(arguments) })
            },
        ))
    }
}

#[test]
fn a_message_sent_while_signed_out_stays_in_the_transcript_and_a_retry_answers_it() {
    use morgan_agent::scripted::Reply;
    let signed_in = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let driver = Flaky {
        signed_in: Arc::clone(&signed_in),
        providers: Mutex::new(
            [ScriptedProvider::new(
                "scripted",
                [
                    Reply::new().tool_call("c1", "echo", json!({"n": 1})).done(),
                    Reply::new().text("r", "Answered.", 3).done(),
                ],
            )]
            .into(),
        ),
    };
    let (_dir, state, id) = setup(driver);
    runtime().block_on(async {
        let mut subscription = state.join_session(&id).unwrap();
        state
            .send_session_message(id.clone(), "Draft copy for the linen napkins".into())
            .unwrap();
        let events = until(&mut subscription, |e| state_is(e, "failed")).await;
        assert_eq!(
            types(&events),
            vec!["state", "item_completed", "error", "state"]
        );
        assert_eq!(
            events[1]["item"]["User"]["text"],
            "Draft copy for the linen napkins"
        );
        assert_eq!(events[2]["kind"], "signed_out");
    });
    assert_eq!(state_of(&state, &id), "failed");

    // A retry while signed out fails the same way, adding nothing.
    runtime().block_on(async {
        let mut subscription = state.join_session(&id).unwrap();
        state.retry_session(id.clone()).unwrap();
        let events = until(&mut subscription, |e| state_is(e, "failed")).await;
        assert!(!types(&events).contains(&"item_completed"));
    });

    // Signed in: the retry answers the stored message, calling the driver's tool on the way.
    signed_in.store(true, std::sync::atomic::Ordering::SeqCst);
    runtime().block_on(async {
        let mut subscription = state.join_session(&id).unwrap();
        state.retry_session(id.clone()).unwrap();
        let events = until(&mut subscription, |e| state_is(e, "completed")).await;
        let finished = events
            .iter()
            .find(|e| e["type"] == "tool_finished")
            .unwrap();
        assert_eq!(finished["succeeded"], true);
    });
    let snapshot = serde_json::to_value(&state.join_session(&id).unwrap().snapshot).unwrap();
    let items = snapshot["items"].as_array().unwrap();
    assert_eq!(items.len(), 4);
    assert_eq!(items[0]["User"]["text"], "Draft copy for the linen napkins");
    assert_eq!(
        items[2]["ToolResult"]["outcome"]["Success"],
        json!({"n": 1})
    );
}

#[test]
fn a_retry_during_a_run_is_refused() {
    let (_dir, state, id) = setup(scripted([stalled()]));
    runtime().block_on(async {
        let mut subscription = state.join_session(&id).unwrap();
        state
            .send_session_message(id.clone(), "think".into())
            .unwrap();
        until(&mut subscription, |e| e["type"] == "text_delta").await;
        assert!(state.retry_session(id.clone()).is_err());
        state.stop_session(id.clone()).unwrap();
        until(&mut subscription, |e| state_is(e, "stopped")).await;
    });
}

#[test]
fn a_run_hands_back_its_final_state_for_the_manager_to_publish_under_its_lock() {
    // `drive` publishes the final state only once it has settled what runs next, so a client that
    // sees `failed` and retries at once is never told the session is still running.
    let (dir, state, id) = setup(Unavailable);
    runtime().block_on(async {
        let mut subscription = state.join_session(&id).unwrap();
        let mut store = Store::open(&dir.path().join("morgan.sqlite3")).unwrap();
        let prompt = Prompt {
            text: "Draft copy for the linen napkins".into(),
            attachments: Vec::new(),
        };
        let (succeeded, ended) = state
            .runs
            .run_once(&mut store, &id, Some(prompt), &RunControl::new())
            .await;
        assert!(!succeeded);
        assert!(matches!(ended, Some(AgentEvent::State(RunState::Failed))));
        let mut published = Vec::new();
        while let Ok(Some(event)) =
            tokio::time::timeout(Duration::from_millis(20), subscription.recv()).await
        {
            published.push(serde_json::to_value(&event).unwrap());
        }
        assert_eq!(types(&published), vec!["state", "item_completed", "error"]);
    });
}

#[path = "app_agent_tools_tests.rs"]
mod agent_tools;

#[test]
fn a_run_is_the_turn_of_the_messages_the_person_has_sent() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = Store::open(&dir.path().join("morgan.sqlite3")).unwrap();
    let session = store.create_session("Copy", json!({})).unwrap();
    assert_eq!(turn_number(&store, &session.id), 1, "a first run is turn 1");
    for (seq, kind) in ["user", "assistant", "user"].iter().enumerate() {
        store
            .append_session_item(&session.id, seq as i64, kind, &json!({}))
            .unwrap();
    }
    assert_eq!(turn_number(&store, &session.id), 2);
    let actor = actor_for(&SessionTurn {
        id: session.id.clone(),
        title: "  ".into(),
        turn: 2,
    });
    assert_eq!(actor.name(), "Agent");
    assert_eq!(
        actor.attribution().unwrap().message,
        format!("session:{} turn:2", session.id)
    );
}

/// Starts streaming, then the plan's usage limit ends the request.
fn limited() -> ScriptedProvider {
    let limit = ProviderError {
        kind: ProviderErrorKind::UsageLimit,
        ..ProviderError::new("Your ChatGPT plan usage limit was reached.")
    };
    ScriptedProvider::new(
        "scripted",
        [vec![
            Ok(ProviderEvent::TextDelta {
                item_id: "r".into(),
                text: "so".into(),
            }),
            Err(limit),
        ]],
    )
    .paced(Duration::from_millis(150))
}

async fn idle(state: &AppState) {
    for _ in 0..200 {
        if state.runs.active().is_empty() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    panic!("the run did not end");
}

fn user_texts(state: &AppState, id: &str) -> Vec<String> {
    let snapshot = serde_json::to_value(&state.join_session(id).unwrap().snapshot).unwrap();
    snapshot["items"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|item| item["User"]["text"].as_str().map(str::to_owned))
        .collect()
}

#[test]
fn a_usage_limit_pauses_and_keeps_the_queue_for_the_next_message() {
    let (_dir, state, id) = setup(scripted([
        limited(),
        reply("two"),
        reply("three"),
        reply("four"),
    ]));
    runtime().block_on(async {
        let mut subscription = state.join_session(&id).unwrap();
        state
            .send_session_message(id.clone(), "one".into())
            .unwrap();
        until(&mut subscription, |e| e["type"] == "text_delta").await;
        state
            .send_session_message(id.clone(), "two".into())
            .unwrap();
        state
            .send_session_message(id.clone(), "three".into())
            .unwrap();
        let events = until(&mut subscription, |e| state_is(e, "paused")).await;
        assert!(!types(&events).contains(&"follow_up_cancelled"));
        let error = events.iter().find(|e| e["type"] == "error").unwrap();
        assert_eq!(error["kind"], "usage_limit");
        idle(&state).await;
        assert_eq!(state_of(&state, &id), "paused");
        let held = serde_json::to_value(&state.join_session(&id).unwrap().snapshot).unwrap();
        assert_eq!(
            held["queued"],
            json!([
                {"text": "two", "attachments": []},
                {"text": "three", "attachments": []},
            ])
        );

        // A new message resumes: the held messages first, in order, then the new one.
        state
            .send_session_message(id.clone(), "four".into())
            .unwrap();
        for _ in 0..3 {
            until(&mut subscription, |e| state_is(e, "completed")).await;
        }
        idle(&state).await;
    });
    assert_eq!(user_texts(&state, &id), ["one", "two", "three", "four"]);
    let snapshot = serde_json::to_value(&state.join_session(&id).unwrap().snapshot).unwrap();
    assert_eq!(snapshot["queued"], json!([]));
}

#[test]
fn continue_after_a_pause_answers_the_transcript_then_the_held_messages() {
    let (_dir, state, id) = setup(scripted([limited(), reply("again"), reply("two")]));
    runtime().block_on(async {
        let mut subscription = state.join_session(&id).unwrap();
        state
            .send_session_message(id.clone(), "one".into())
            .unwrap();
        until(&mut subscription, |e| e["type"] == "text_delta").await;
        state
            .send_session_message(id.clone(), "two".into())
            .unwrap();
        until(&mut subscription, |e| state_is(e, "paused")).await;
        idle(&state).await;

        state.retry_session(id.clone()).unwrap();
        let events = until(&mut subscription, |e| state_is(e, "completed")).await;
        assert!(!types(&events).contains(&"follow_up_started"));
        let events = until(&mut subscription, |e| state_is(e, "completed")).await;
        assert_eq!(types(&events).first(), Some(&"follow_up_started"));
        idle(&state).await;
    });
    assert_eq!(user_texts(&state, &id), ["one", "two"]);
}
