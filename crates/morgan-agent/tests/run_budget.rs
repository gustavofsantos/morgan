//! A run's budget, its pause, the bounded retry of a refused request, and a session's token
//! totals (#73). Scripts come from `scripted::Reply`.

use std::{
    sync::{Arc, Mutex},
    time::Duration,
};

use morgan_agent::{
    agent::{
        AgentEvent, Budget, Item, Prompt, ProviderError, ProviderErrorKind, RunControl, RunError,
        RunState, SessionUsage, Settings, ToolDefinition, ToolOutcome,
    },
    events::{RunHub, SessionEvent},
    run::Run,
    scripted::{Reply, ScriptedProvider},
    session::{
        RunOptions, create_session, load_transcript, load_usage, record_failed_prompt,
        run_session_turn, run_session_turn_with_control,
    },
    tools::{NoTools, ToolSet},
};
use morgan_core::{Store, sessions::SessionState};
use serde_json::json;

fn settings(budget: Budget) -> Settings {
    Settings {
        model: "scripted".into(),
        instructions: None,
        reasoning_effort: None,
        budget,
    }
}

fn prompt(text: &str) -> Prompt {
    Prompt {
        text: text.into(),
        attachments: Vec::new(),
    }
}

fn echo() -> ToolSet {
    ToolSet::new().with(
        ToolDefinition {
            name: "echo".into(),
            description: "echo tool".into(),
            input_schema: json!({"type": "object"}),
        },
        |arguments| Box::pin(async move { ToolOutcome::Success(arguments) }),
    )
}

fn failure(kind: ProviderErrorKind) -> ProviderError {
    ProviderError {
        kind,
        ..ProviderError::new("scripted failure")
    }
}

/// A tool call that reports `tokens` input tokens, so the model keeps working.
fn call(id: &str, tokens: u64) -> Vec<Result<morgan_agent::agent::ProviderEvent, ProviderError>> {
    Reply::new()
        .tool_call(id, "echo", json!({"n": id}))
        .usage(tokens, 0)
        .done()
}

fn last_state(events: &[AgentEvent]) -> Option<RunState> {
    events.iter().rev().find_map(|event| match event {
        AgentEvent::State(state) => Some(*state),
        _ => None,
    })
}

const NO_WAIT: [Duration; 2] = [Duration::ZERO; 2];

#[tokio::test]
async fn a_run_pauses_once_it_has_spent_its_token_budget_with_every_call_answered() {
    let mut provider = ScriptedProvider::new("c", [call("a", 600), call("b", 600), call("c", 600)]);
    let settings = settings(Budget {
        max_requests: 300,
        max_tokens: 1_000,
    });
    let (mut history, mut events) = (Vec::new(), Vec::new());
    let result = Run::new(&mut provider, &mut echo(), &settings)
        .turn(&mut history, Some(prompt("Restock the aprons")), |event| {
            events.push(event)
        })
        .await;

    assert_eq!(result, Err(RunError::TokenLimit(1_000)));
    assert_eq!(provider.requests().len(), 2, "600 + 600 passes 1 000");
    assert!(matches!(
        &events[events.len() - 2],
        AgentEvent::Error(RunError::TokenLimit(1_000))
    ));
    assert_eq!(last_state(&events), Some(RunState::Paused));
    let results = history
        .iter()
        .filter(|item| matches!(item, Item::ToolResult { .. }))
        .count();
    assert_eq!(results, 2);
    assert!(
        RunError::TokenLimit(1_000)
            .to_string()
            .contains("1000 tokens")
    );
}

#[tokio::test]
async fn the_request_budget_comes_from_the_settings() {
    let mut provider = ScriptedProvider::new("c", [call("a", 1), call("b", 1), call("c", 1)]);
    let settings = settings(Budget {
        max_requests: 1,
        ..Budget::default()
    });
    let mut history = Vec::new();
    let result = Run::new(&mut provider, &mut echo(), &settings)
        .turn(&mut history, Some(prompt("Check stock")), |_| {})
        .await;
    assert_eq!(result, Err(RunError::TurnLimit(1)));
    assert_eq!(provider.requests().len(), 1);
}

#[test]
fn settings_saved_before_budgets_read_with_the_defaults() {
    let saved = json!({"model": "default", "instructions": null, "reasoning_effort": null});
    let settings: Settings = serde_json::from_value(saved).unwrap();
    assert_eq!(settings.budget, Budget::default());
    assert!(Budget::default().max_requests >= 100);
    let partial: Budget = serde_json::from_value(json!({"max_requests": 12})).unwrap();
    assert_eq!(partial.max_tokens, Budget::DEFAULT_MAX_TOKENS);
}

#[tokio::test]
async fn a_refused_request_is_asked_again_after_each_wait_then_answers() {
    let mut provider = ScriptedProvider::new("c", [])
        .refusing(failure(ProviderErrorKind::Retryable))
        .then(Reply::new().text("m", "Back online.", 4).done());
    let (mut history, mut events) = (Vec::new(), Vec::new());
    let result = Run::new(&mut provider, &mut NoTools, &settings(Budget::default()))
        .retry_delays(&NO_WAIT)
        .turn(&mut history, Some(prompt("Price the aprons")), |event| {
            events.push(event)
        })
        .await;

    assert!(result.is_ok());
    assert_eq!(provider.requests().len(), 2);
    let retries: Vec<_> = events
        .iter()
        .filter_map(|event| match event {
            AgentEvent::Retrying {
                attempt, attempts, ..
            } => Some((*attempt, *attempts)),
            _ => None,
        })
        .collect();
    assert_eq!(retries, [(1, 2)]);
}

#[tokio::test]
async fn retries_are_bounded_and_the_last_refusal_fails_the_run() {
    let refused = || failure(ProviderErrorKind::Retryable);
    let mut provider = ScriptedProvider::new("c", [])
        .refusing(refused())
        .refusing(refused())
        .refusing(refused())
        .then(Reply::new().text("m", "never asked", 4).done());
    let (mut history, mut events) = (Vec::new(), Vec::new());
    let result = Run::new(&mut provider, &mut NoTools, &settings(Budget::default()))
        .retry_delays(&NO_WAIT)
        .turn(&mut history, Some(prompt("Price the aprons")), |event| {
            events.push(event)
        })
        .await;

    assert!(matches!(
        result,
        Err(RunError::Provider(error)) if error.kind == ProviderErrorKind::Retryable
    ));
    assert_eq!(provider.requests().len(), 3, "one ask and two retries");
    let retries = events
        .iter()
        .filter(|event| matches!(event, AgentEvent::Retrying { .. }))
        .count();
    assert_eq!(retries, 2);
    assert_eq!(last_state(&events), Some(RunState::Failed));
}

#[tokio::test]
async fn other_refusals_and_usage_limits_are_never_retried() {
    for (kind, ended) in [
        (ProviderErrorKind::UsageLimit, RunState::Paused),
        (ProviderErrorKind::SignedOut, RunState::Failed),
    ] {
        let mut provider = ScriptedProvider::new("c", []).refusing(failure(kind));
        let (mut history, mut events) = (Vec::new(), Vec::new());
        let result = Run::new(&mut provider, &mut NoTools, &settings(Budget::default()))
            .retry_delays(&NO_WAIT)
            .turn(&mut history, Some(prompt("Price the aprons")), |event| {
                events.push(event)
            })
            .await;
        assert!(result.is_err());
        assert_eq!(provider.requests().len(), 1);
        assert_eq!(last_state(&events), Some(ended));
        assert!(
            !events
                .iter()
                .any(|e| matches!(e, AgentEvent::Retrying { .. }))
        );
    }
}

#[tokio::test]
async fn stop_ends_the_wait_before_a_retry() {
    let mut provider =
        ScriptedProvider::new("c", []).refusing(failure(ProviderErrorKind::Retryable));
    let control = RunControl::new();
    let long = [Duration::from_secs(600)];
    let mut history = Vec::new();
    let result = Run::new(&mut provider, &mut NoTools, &settings(Budget::default()))
        .control(&control)
        .retry_delays(&long)
        .turn(&mut history, Some(prompt("Price the aprons")), |event| {
            if matches!(event, AgentEvent::Retrying { .. }) {
                control.stop();
            }
        })
        .await;
    assert_eq!(result, Err(RunError::Stopped));
    assert_eq!(provider.requests().len(), 1);
}

fn store() -> (tempfile::TempDir, Store) {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(&dir.path().join("morgan.sqlite3")).unwrap();
    (dir, store)
}

#[tokio::test]
async fn a_session_adds_up_its_usage_across_runs_and_keeps_it() {
    let (_dir, mut store) = store();
    let session = create_session(&mut store, "Restock plan", &settings(Budget::default())).unwrap();
    let reply = |text: &str, input| Reply::new().text("m", text, 8).usage(input, 20).done();
    let mut totals = Vec::new();
    for (text, input) in [("First.", 1_000), ("Second.", 1_500)] {
        let mut provider = ScriptedProvider::new("c", [reply(text, input)]);
        run_session_turn(
            &mut store,
            &session.id,
            &mut provider,
            &mut NoTools,
            prompt(text),
            |event| {
                if let AgentEvent::SessionUsage(usage) = event {
                    totals.push(usage);
                }
            },
        )
        .await
        .unwrap();
    }
    let expected = SessionUsage {
        input_tokens: 2_500,
        output_tokens: 40,
        cached_input_tokens: 0,
        reasoning_tokens: 0,
        requests: 2,
    };
    assert_eq!(totals.last(), Some(&expected));
    assert_eq!(totals[0].input_tokens, 1_000);
    assert_eq!(load_usage(&store, &session.id).unwrap(), expected);

    // A joiner sees the totals in its snapshot.
    let hub = RunHub::new();
    let joined = hub.join(&store, &session.id).unwrap();
    assert!(matches!(
        joined.snapshot,
        SessionEvent::Snapshot { usage, .. } if usage == expected
    ));
}

#[tokio::test]
async fn a_budget_or_usage_limit_leaves_the_session_paused_and_its_history_whole() {
    let (_dir, mut store) = store();
    let tight = settings(Budget {
        max_requests: 1,
        ..Budget::default()
    });
    let session = create_session(&mut store, "Restock plan", &tight).unwrap();
    let mut provider = ScriptedProvider::new("c", [call("a", 10), call("b", 10)]);
    let mut states = Vec::new();
    let result = run_session_turn_with_control(
        &mut store,
        &session.id,
        &mut provider,
        &mut echo(),
        prompt("Restock"),
        RunOptions::default(),
        |event| {
            if let AgentEvent::State(state) = event {
                states.push(state);
            }
        },
    )
    .await;
    assert_eq!(result, Err(RunError::TurnLimit(1)));
    assert_eq!(states, [RunState::Running, RunState::Paused]);
    assert_eq!(
        store.session(&session.id).unwrap().state,
        SessionState::Paused
    );
    // Continue: the stored transcript runs again with no new message, and every call is answered.
    assert_eq!(load_transcript(&store, &session.id).unwrap().len(), 3);

    // A usage limit before any request pauses too, keeping the message for later.
    let states = Arc::new(Mutex::new(Vec::new()));
    let seen = Arc::clone(&states);
    record_failed_prompt(
        &mut store,
        &session.id,
        prompt("Then price them"),
        RunError::Provider(failure(ProviderErrorKind::UsageLimit)),
        move |event| {
            if let AgentEvent::State(state) = event {
                seen.lock().unwrap().push(state);
            }
        },
    )
    .unwrap();
    assert_eq!(
        *states.lock().unwrap(),
        [RunState::Running, RunState::Paused]
    );
    assert_eq!(
        store.session(&session.id).unwrap().state,
        SessionState::Paused
    );
    let items = load_transcript(&store, &session.id).unwrap();
    assert!(matches!(items.last(), Some(Item::User(p)) if p.text == "Then price them"));
}
