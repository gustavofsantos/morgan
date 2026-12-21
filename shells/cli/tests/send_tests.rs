//! `morgan send` and the reading commands, end to end through the real binary: the runner of a
//! support factory posts tickets to `#sup-triage` by key, and a repeated tick posts nothing.

use std::path::Path;
use std::process::Command;

use serde_json::{Value, json};

mod support;

use support::{create_agent, line, morgan};

const TICKET: [&str; 11] = [
    "send",
    "#sup-triage",
    "--key",
    "jira:SUP-123",
    "--once",
    "jira:SUP-123@2026-12-21T14:02",
    "--subject",
    "SUP-123 · Boleto gerado em dobro",
    "--body-file",
    "-",
    "--json",
];

const TEXT: &str = "Cliente diz que pagou um boleto e recebeu outro igual.";

/// A Morgan with `#sup-triage` and the ticket SUP-123 sent to it; its `send` answer.
fn with_ticket(home: &Path) -> Value {
    morgan(home, &["mailboxes"], None);
    create_agent(home, "sup-triage");
    let first = morgan(home, &TICKET, Some(TEXT));
    assert_eq!(first.status.code(), Some(0), "{first:?}");
    line(&first)
}

#[test]
fn the_runner_sends_tickets_by_key_and_a_repeated_tick_posts_nothing() {
    let home = tempfile::tempdir().unwrap();
    let home = home.path();
    let empty = morgan(home, &["mailboxes", "--json"], None);
    assert_eq!(line(&empty)["mailboxes"], json!([]));
    let first = with_ticket(home);
    assert_eq!(first["ok"], true);
    assert_eq!(first["mailbox"], "#sup-triage");
    assert_eq!(first["key"], "jira:SUP-123");
    assert_eq!(first["created"], true);
    assert_eq!(first["duplicate"], false);
    assert!(
        first["thread"]
            .as_str()
            .unwrap()
            .starts_with("morgan://thread/")
    );

    let again = line(&morgan(home, &TICKET, Some(TEXT)));
    assert_eq!(again["duplicate"], true);
    assert_eq!(again["message"], first["message"]);
    let repeated = morgan(home, &TICKET[..10], Some(TEXT));
    assert!(String::from_utf8_lossy(&repeated.stdout).starts_with("Já estava em #sup-triage"));
}

#[test]
fn the_runner_reads_the_thread_of_a_ticket_by_key() {
    let home = tempfile::tempdir().unwrap();
    let home = home.path();
    let first = with_ticket(home);
    let thread = first["thread"].as_str().unwrap();
    let update = morgan(
        home,
        &[
            "send",
            "sup-triage",
            "--key",
            "jira:SUP-123",
            "--once",
            "jira:SUP-123@2026-12-21T15:30",
            "--body",
            "O cliente mandou o número do segundo boleto.",
            "--from",
            "support-factory",
        ],
        None,
    );
    assert_eq!(update.status.code(), Some(0));
    assert!(String::from_utf8_lossy(&update.stdout).starts_with("Postado em #sup-triage"));

    let args = [
        "thread",
        "--key",
        "jira:SUP-123",
        "--mailbox",
        "sup-triage",
        "--json",
    ];
    let found = line(&morgan(home, &args, None));
    assert_eq!(found["thread"]["address"], thread);
    assert_eq!(found["thread"]["key"], "jira:SUP-123");
    let from_runner = found["messages"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|message| message["author"]["name"] == "support-factory")
        .count();
    assert_eq!(from_runner, 2);

    let args = ["threads", "sup-triage", "--key", "jira:SUP-123", "--json"];
    let listed = line(&morgan(home, &args, None));
    assert_eq!(listed["threads"].as_array().unwrap().len(), 1);
    let by_address = morgan(home, &["thread", thread], None);
    assert!(String::from_utf8_lossy(&by_address.stdout).contains("jira:SUP-123"));
}

#[test]
fn wrong_use_missing_mailboxes_and_a_silent_daemon_have_their_own_exit_codes() {
    let home = tempfile::tempdir().unwrap();
    let home = home.path();
    morgan(home, &["mailboxes"], None);
    create_agent(home, "sup-triage");

    let typo = morgan(
        home,
        &[
            "send",
            "sup-triag",
            "--subject",
            "x",
            "--body",
            "y",
            "--json",
        ],
        None,
    );
    assert_eq!(typo.status.code(), Some(3));
    let typo = line(&typo);
    assert_eq!(typo["ok"], false);
    assert_eq!(typo["error"], "not_found");
    assert_eq!(
        typo["message"],
        "No mailbox #sup-triag. Did you mean #sup-triage?"
    );

    let both = morgan(
        home,
        &[
            "send",
            "sup-triage",
            "--key",
            "a",
            "--thread",
            "b",
            "--body",
            "y",
        ],
        None,
    );
    assert_eq!(both.status.code(), Some(2));
    assert!(String::from_utf8_lossy(&both.stderr).contains("--key ou --thread"));
    let no_body = morgan(home, &["send", "sup-triage", "--key", "a", "--json"], None);
    assert_eq!(line(&no_body)["error"], "invalid");
    let unknown = morgan(home, &["threads", "sup-triage", "--colour", "red"], None);
    assert_eq!(unknown.status.code(), Some(2));
    let gone = morgan(home, &["thread", "morgan://thread/nope", "--json"], None);
    assert_eq!(gone.status.code(), Some(3));
    let far = morgan(
        home,
        &["send", "billing", "--subject", "x", "--body", "y"],
        None,
    );
    assert!(String::from_utf8_lossy(&far.stderr).contains("No mailbox #billing."));

    let unset = Command::new(support::MORGAN)
        .args(["mailboxes", "--json"])
        .env_remove("HOME")
        .env_remove("MORGAN_HOME")
        .output()
        .unwrap();
    assert_eq!(unset.status.code(), Some(4));
}
