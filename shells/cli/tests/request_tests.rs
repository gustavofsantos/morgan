//! `morgan request`, end to end: the hook of the triage agent parks a Jira comment, the person
//! approves it in the app, and the runner claims it, checks its hash and says it was executed.

mod support;

use std::path::Path;

use serde_json::{Value, json};
use support::{app, create_agent, line, morgan, morgan_with};

/// `#sup-triage` with the thread of SUP-123; its address.
fn ticket(home: &Path) -> String {
    morgan(home, &["mailboxes"], None);
    create_agent(home, "sup-triage");
    let args = [
        "send",
        "sup-triage",
        "--key",
        "jira:SUP-123",
        "--subject",
        "SUP-123",
        "--body",
        "Pagou duas vezes.",
        "--json",
    ];
    line(&morgan(home, &args, None))["thread"]
        .as_str()
        .unwrap()
        .to_owned()
}

const CALL: &str = r#"{"hook_event_name":"PreToolUse","tool_name":"mcp__atlassian__addCommentToJiraIssue","tool_input":{"issueKey":"SUP-123","body":"Pode nos enviar o número do segundo boleto?"}}"#;

/// What the hook answers Claude Code during a run on `thread`.
fn hook(home: &Path, thread: &str) -> Value {
    let vars = [
        ("MORGAN_THREAD", thread),
        ("MORGAN_KEY", "jira:SUP-123"),
        ("MORGAN_AGENT", "Triage agent"),
    ];
    let hooked = morgan_with(home, &["request", "park", "--hook", "claude"], CALL, &vars);
    assert_eq!(hooked.status.code(), Some(0));
    line(&hooked)["hookSpecificOutput"].clone()
}

/// The one request of a state.
fn only(home: &Path, state: &str) -> Value {
    let listed = line(&morgan(
        home,
        &["request", "list", "--state", state, "--json"],
        None,
    ));
    assert_eq!(listed["requests"].as_array().unwrap().len(), 1, "{listed}");
    listed["requests"][0].clone()
}

#[test]
fn the_hook_parks_the_write_and_denies_the_call() {
    let home = tempfile::tempdir().unwrap();
    let home = home.path();
    let thread = ticket(home);
    let answer = hook(home, &thread);
    assert_eq!(answer["permissionDecision"], "deny");
    let reason = answer["permissionDecisionReason"].as_str().unwrap();
    assert!(reason.contains("morgan://request/"), "{reason}");
    let request = only(home, "parked");
    assert_eq!(request["target"], "jira:SUP-123");
    assert_eq!(request["author"]["name"], "Triage agent");
    assert_eq!(request["payload"]["input"]["issueKey"], "SUP-123");
    let by_kind = line(&morgan(
        home,
        &["request", "list", "--kind", "mcp__*", "--json"],
        None,
    ));
    assert_eq!(by_kind["requests"].as_array().unwrap().len(), 1);
}

#[test]
fn the_runner_executes_what_the_person_approved() {
    let home = tempfile::tempdir().unwrap();
    let home = home.path();
    let thread = ticket(home);
    hook(home, &thread);
    let request = only(home, "parked");
    let address = request["address"].as_str().unwrap();
    let decided = app(
        home,
        "decideRequest",
        json!({"request": address, "approve": true, "hash": request["hash"]}),
    );
    assert_eq!(decided["ok"]["value"]["state"], "approved", "{decided}");
    only(home, "approved");

    let claim = [
        "request", "claim", address, "--runner", "factory", "--lease", "5m", "--json",
    ];
    let claimed = morgan(home, &claim, None);
    assert_eq!(claimed.status.code(), Some(0), "{claimed:?}");
    assert_eq!(line(&claimed)["state"], "claimed");
    let finish = [
        "request",
        "done",
        address,
        "--runner",
        "factory",
        "--result",
        "comment 10023",
        "--json",
    ];
    assert_eq!(line(&morgan(home, &finish, None))["state"], "executed");
    let read = line(&morgan(home, &["thread", &thread, "--json"], None));
    let said: Vec<&str> = read["messages"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|message| message["body"].as_str())
        .collect();
    assert!(
        said.iter()
            .any(|body| body.ends_with("was executed: comment 10023")),
        "{said:?}"
    );
    assert_eq!(
        morgan(home, &finish[..7], None).status.code(),
        Some(2),
        "done only once"
    );
}

#[test]
fn a_runner_parks_by_hand_and_says_it_failed() {
    let home = tempfile::tempdir().unwrap();
    let home = home.path();
    let thread = ticket(home);
    let park = [
        "request",
        "park",
        "--thread",
        &thread,
        "--kind",
        "dlq.reprocess",
        "--target",
        "billing",
        "--payload-file",
        "-",
        "--ttl",
        "2h",
        "--json",
    ];
    let parked = line(&morgan(
        home,
        &park,
        Some(r#"{"queue": "billing", "ids": [7]}"#),
    ));
    let ttl = parked["expiresAt"].as_i64().unwrap() - parked["createdAt"].as_i64().unwrap();
    assert_eq!(ttl, 2 * 60 * 60 * 1000);
    let address = parked["address"].as_str().unwrap();
    app(
        home,
        "decideRequest",
        json!({"request": address, "approve": true, "hash": parked["hash"]}),
    );
    morgan(
        home,
        &["request", "claim", address, "--from", "factory"],
        None,
    );
    let fail = [
        "request", "fail", address, "--from", "factory", "--error", "Jira 403", "--json",
    ];
    assert_eq!(line(&morgan(home, &fail, None))["state"], "failed");
}

#[test]
fn the_hook_lets_calls_through_outside_a_run_and_wrong_use_is_refused() {
    let home = tempfile::tempdir().unwrap();
    let home = home.path();
    let thread = ticket(home);
    let outside = morgan_with(home, &["request", "park", "--hook", "claude"], CALL, &[]);
    assert_eq!(
        (outside.status.code(), outside.stdout.is_empty()),
        (Some(0), true)
    );
    let gone = hook(home, "morgan://thread/nope");
    assert!(
        gone["permissionDecisionReason"]
            .as_str()
            .unwrap()
            .contains("could not park")
    );
    for wrong in [
        vec![
            "request",
            "park",
            "--thread",
            &thread,
            "--kind",
            "x",
            "--target",
            "y",
            "--payload",
            "{",
        ],
        vec!["request", "park", "--kind", "x"],
        vec!["request", "claim"],
        vec!["request", "done", "morgan://request/x"],
        vec!["request", "claim", "morgan://request/x", "--lease", "5w"],
        vec!["request", "nope"],
    ] {
        assert_eq!(
            morgan(home, &wrong, None).status.code(),
            Some(2),
            "{wrong:?}"
        );
    }
}
