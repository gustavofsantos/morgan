//! Approval requests: the triage agent parks a comment for SUP-123, the person approves that exact
//! payload, a runner claims it, executes it and says how it went; every outcome reaches the thread.
//! The tests share one clock that only moves forward.

mod support;

use std::sync::atomic::{AtomicI64, Ordering};

use morgan_core::{Core, CoreError, Ctx, Decision, Outcome, Park, Post, RequestFilter};
use morgan_protocol::{AgentInit, ApprovalRequest, Item, RequestState, payload_hash};
use serde_json::json;
use support::{Events, me};

static NOW: AtomicI64 = AtomicI64::new(1_000_000);

fn now() -> i64 {
    NOW.load(Ordering::SeqCst)
}

fn later(ms: i64) {
    NOW.fetch_add(ms, Ordering::SeqCst);
}

const MINUTE: i64 = 60 * 1000;

fn triage() -> Ctx {
    Ctx::agent("Triage agent", "conn-triage")
}

fn runner() -> Ctx {
    Ctx::agent("support-factory", "conn-runner")
}

/// `#sup-triage` with the thread of SUP-123, sent by the runner.
fn setup() -> (Core, Events, String) {
    let (core, events) = support::core();
    let mut core = core.with_clock(now);
    core.create_agent(
        &me(),
        AgentInit {
            name: "Triage agent".into(),
            mailbox: "sup-triage".into(),
            ..Default::default()
        },
    )
    .unwrap();
    let sent = core
        .send_mail(
            &runner(),
            Post {
                agent: "sup-triage".into(),
                key: Some("jira:SUP-123".into()),
                subject: Some("SUP-123 · Boleto gerado em dobro".into()),
                body: "Cliente pagou duas vezes.".into(),
                ..Post::default()
            },
        )
        .unwrap();
    events.wakes();
    (core, events, sent.thread)
}

fn comment(thread: &str) -> Park {
    Park {
        thread: thread.to_owned(),
        kind: "jira.comment".into(),
        target: "jira:SUP-123".into(),
        summary: Some("Pedir o número do segundo boleto".into()),
        payload: json!({"body": "Olá! Pode nos enviar o número do segundo boleto?"}),
        ttl: None,
    }
}

fn park(core: &mut Core, thread: &str) -> ApprovalRequest {
    core.park_request(&triage(), comment(thread)).unwrap().value
}

fn last_message(core: &mut Core, thread: &str) -> String {
    let id = thread.trim_start_matches("morgan://thread/");
    core.open_thread(&me(), id)
        .unwrap()
        .messages
        .last()
        .unwrap()
        .body
        .clone()
}

#[test]
fn a_parked_request_waits_for_the_person() {
    let (mut core, _, thread) = setup();
    let request = park(&mut core, &thread);
    assert_eq!(request.state, RequestState::Parked);
    assert!(request.address.starts_with("morgan://request/"));
    assert_eq!(request.hash, payload_hash(&request.payload));
    assert_eq!(request.expires_at - request.created_at, 24 * 60 * MINUTE);
    let summary = &core.list_threads(&me(), Some("sup-triage")).unwrap()[0];
    assert_eq!((summary.parked, summary.needs_you), (1, true));
}

#[test]
fn an_approved_request_is_claimed_executed_and_tells_the_thread() {
    let (mut core, events, thread) = setup();
    let request = park(&mut core, &thread);
    let approved = core
        .decide_request(
            &me(),
            &request.id,
            Decision {
                approve: true,
                hash: request.hash.clone(),
                note: None,
            },
        )
        .unwrap()
        .value;
    assert_eq!(approved.state, RequestState::Approved);
    assert!(
        events.wakes().is_empty(),
        "approving wakes nobody: the runner executes"
    );

    let before = now();
    let claimed = core
        .claim_request(&runner(), &request.address, "factory", Some(60 * MINUTE))
        .unwrap()
        .value;
    assert_eq!(claimed.state, RequestState::Claimed);
    assert!(claimed.claim.as_ref().unwrap().until >= before + 60 * MINUTE);
    let other = core.claim_request(&runner(), &request.id, "other-factory", None);
    assert!(
        matches!(other, Err(CoreError::Invalid(_))),
        "a claim holds for its lease"
    );

    let done = core
        .finish_request(
            &runner(),
            &request.id,
            "factory",
            Outcome::Done("comment 10023".into()),
        )
        .unwrap()
        .value;
    assert_eq!(
        (done.state, done.outcome.as_deref()),
        (RequestState::Executed, Some("comment 10023"))
    );
    assert!(last_message(&mut core, &thread).ends_with("was executed: comment 10023"));
    assert_eq!(
        events.wakes(),
        vec![(request.agent_id.clone(), request.thread_id.clone())]
    );
    let read = core.read(&me(), &request.address).unwrap();
    assert!(matches!(read, Item::Request(found) if found.state == RequestState::Executed));
    let content = core.open_thread(&me(), &request.thread_id).unwrap();
    assert_eq!(content.requests.len(), 1);
}

#[test]
fn only_the_person_decides_and_only_for_the_payload_they_saw() {
    let (mut core, events, thread) = setup();
    let request = park(&mut core, &thread);
    let by_agent = core.decide_request(
        &triage(),
        &request.id,
        Decision {
            approve: true,
            hash: request.hash.clone(),
            note: None,
        },
    );
    assert!(matches!(by_agent, Err(CoreError::Invalid(_))));
    let stale = core.decide_request(
        &me(),
        &request.id,
        Decision {
            approve: true,
            hash: "sha256:other".to_owned(),
            note: None,
        },
    );
    assert!(matches!(stale, Err(CoreError::Invalid(_))));

    let rejected = core
        .decide_request(
            &me(),
            &request.id,
            Decision {
                approve: false,
                hash: request.hash.clone(),
                note: Some("Não peça dados por comentário".into()),
            },
        )
        .unwrap()
        .value;
    assert_eq!(rejected.state, RequestState::Rejected);
    assert!(last_message(&mut core, &thread).contains("rejected the request"));
    assert!(last_message(&mut core, &thread).ends_with("Não peça dados por comentário"));
    assert_eq!(events.wakes().len(), 1, "a rejection wakes the agent");
    let again = core.decide_request(
        &me(),
        &request.id,
        Decision {
            approve: true,
            hash: request.hash.clone(),
            note: None,
        },
    );
    assert!(matches!(again, Err(CoreError::Invalid(_))));
    let unapproved = core.claim_request(&runner(), &request.id, "factory", None);
    assert!(matches!(unapproved, Err(CoreError::Invalid(_))));
}

#[test]
fn a_dead_runner_gives_the_request_back_and_a_failure_tells_the_thread() {
    let (mut core, _, thread) = setup();
    let request = park(&mut core, &thread);
    core.decide_request(
        &me(),
        &request.id,
        Decision {
            approve: true,
            hash: request.hash.clone(),
            note: None,
        },
    )
    .unwrap();
    core.claim_request(&runner(), &request.id, "factory", Some(MINUTE))
        .unwrap();
    let early = core.finish_request(
        &runner(),
        &request.id,
        "other-factory",
        Outcome::Done("x".into()),
    );
    assert!(
        matches!(early, Err(CoreError::Invalid(_))),
        "only the runner that claimed it says how it went"
    );
    later(2 * MINUTE);
    let taken = core
        .claim_request(&runner(), &request.id, "other-factory", None)
        .unwrap()
        .value;
    assert_eq!(taken.claim.unwrap().runner, "other-factory");
    let failed = core
        .finish_request(
            &runner(),
            &request.id,
            "other-factory",
            Outcome::Failed("Jira 403".into()),
        )
        .unwrap()
        .value;
    assert_eq!(failed.state, RequestState::Failed);
    assert!(last_message(&mut core, &thread).ends_with("failed: Jira 403"));
    let bad_lease = core.claim_request(&runner(), &request.id, "factory", Some(0));
    assert!(matches!(bad_lease, Err(CoreError::Invalid(_))));
}

#[test]
fn a_request_nobody_decides_expires_and_tells_the_thread() {
    let (mut core, events, thread) = setup();
    let request = core
        .park_request(
            &triage(),
            Park {
                ttl: Some(10 * MINUTE),
                ..comment(&thread)
            },
        )
        .unwrap()
        .value;
    assert_eq!(core.expire_requests(&me()).unwrap(), 0);
    later(11 * MINUTE);
    assert_eq!(core.expire_requests(&me()).unwrap(), 1);
    let expired = core
        .list_requests(
            &me(),
            &RequestFilter {
                state: Some(RequestState::Expired),
                ..Default::default()
            },
        )
        .unwrap();
    assert_eq!(expired[0].id, request.id);
    assert!(last_message(&mut core, &thread).contains("expired"));
    assert_eq!(events.wakes().len(), 1);
    let late = core.decide_request(
        &me(),
        &request.id,
        Decision {
            approve: true,
            hash: request.hash.clone(),
            note: None,
        },
    );
    assert!(matches!(late, Err(CoreError::Invalid(_))));
}

#[test]
fn requests_are_listed_by_kind_and_thread_and_bad_ones_are_refused() {
    let (mut core, _, thread) = setup();
    park(&mut core, &thread);
    core.park_request(
        &triage(),
        Park {
            kind: "dlq.reprocess".into(),
            payload: json!({"queue": "billing"}),
            ..comment(&thread)
        },
    )
    .unwrap();
    let jira = RequestFilter {
        kind: Some("jira.*".into()),
        ..Default::default()
    };
    assert_eq!(core.list_requests(&me(), &jira).unwrap().len(), 1);
    let exact = RequestFilter {
        kind: Some("dlq.reprocess".into()),
        thread: Some(thread.clone()),
        ..Default::default()
    };
    assert_eq!(core.list_requests(&me(), &exact).unwrap().len(), 1);
    let elsewhere = RequestFilter {
        thread: Some("morgan://thread/other".into()),
        ..Default::default()
    };
    assert!(core.list_requests(&me(), &elsewhere).unwrap().is_empty());

    for bad in [
        Park {
            kind: "jira comment".into(),
            ..comment(&thread)
        },
        Park {
            target: String::new(),
            ..comment(&thread)
        },
        Park {
            payload: serde_json::Value::Null,
            ..comment(&thread)
        },
        Park {
            summary: Some("x".repeat(201)),
            ..comment(&thread)
        },
        Park {
            ttl: Some(0),
            ..comment(&thread)
        },
    ] {
        assert!(matches!(
            core.park_request(&triage(), bad),
            Err(CoreError::Invalid(_))
        ));
    }
    let gone = core.park_request(&triage(), comment("morgan://thread/nope"));
    assert!(matches!(gone, Err(CoreError::NotFound(_))));
    let unnamed = core
        .park_request(
            &triage(),
            Park {
                summary: None,
                ..comment(&thread)
            },
        )
        .unwrap()
        .value;
    assert_eq!(unnamed.summary, "jira.comment on jira:SUP-123");
}

#[test]
fn the_hash_is_of_the_canonical_payload() {
    let a = json!({"body": "Olá", "meta": {"b": 1, "a": [true, null]}});
    let b: serde_json::Value =
        serde_json::from_str(r#"{"meta":{"a":[true,null],"b":1},"body":"Olá"}"#).unwrap();
    assert_eq!(payload_hash(&a), payload_hash(&b));
    assert_ne!(payload_hash(&a), payload_hash(&json!({"body": "Oi"})));
    assert_eq!(
        morgan_protocol::canonical(&b),
        r#"{"body":"Olá","meta":{"a":[true,null],"b":1}}"#
    );
    assert_eq!(RequestState::parse("claimed"), Some(RequestState::Claimed));
    assert_eq!(RequestState::parse("nope"), None);
}
