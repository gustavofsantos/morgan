use std::process::Stdio;
use std::thread;
use std::time::Duration;

use crate::support::Mi;

/// An issue with one question asked on it, which is comment c1.
fn asked() -> Mi {
    let mi = Mi::new();
    let token = mi.token("asker", "tasks");
    mi.ok(&["issue", "create", "--token", &token, "--title", "First"]);
    let said = mi.ok(&[
        "issue", "comment", "MOR-1", "Keep it?", "--answer", "Yes", "--token", &token,
    ]);
    assert_eq!(
        said,
        "✓ Comment c1 added by asker, with 1 answer as a button\n"
    );
    mi.ok(&["token", "release", &token]);
    mi
}

#[test]
fn a_reply_given_before_the_wait_is_found_after_the_question() {
    let mi = asked();
    mi.owner_says(1, "Yes");
    let reply = mi.ok(&["issue", "wait", "MOR-1", "--after", "c1"]);
    assert!(
        reply.contains("✓ You have a reply\ncomment: c2\ntext: Yes\ncolumn: backlog\n"),
        "{reply}"
    );
    let json = mi
        .run(&["issue", "wait", "MOR-1", "--after", "c1", "--json"])
        .1;
    assert!(json.contains("\"comment\":\"c2\""), "{json}");
}

#[test]
fn the_wait_goes_on_until_the_owner_speaks() {
    let mi = asked();
    let waiting = mi
        .command(&["issue", "wait", "MOR-1", "--timeout", "30s"])
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    // Long enough for the first look, so that what follows is new to it.
    thread::sleep(Duration::from_secs(1));
    mi.owner_says(1, "Let it break");
    let output = waiting.wait_with_output().unwrap();
    assert!(output.status.success());
    let text = String::from_utf8(output.stdout).unwrap();
    assert!(text.contains("text: Let it break"), "{text}");
}

#[test]
fn agents_do_not_answer_and_time_runs_out() {
    let mi = asked();
    let (status, text) = mi.exit(&["issue", "wait", "MOR-1", "--after", "c0", "--timeout", "0s"]);
    assert_eq!(status, Some(2), "{text}");
    assert!(text.contains("✗ No reply yet"), "{text}");
    let missing = mi.refused(&["issue", "wait", "MOR-9"]);
    assert!(missing.contains("no issue MOR-9"), "{missing}");
    let wrong = mi.refused(&["issue", "wait", "MOR-1", "--timeout", "soon"]);
    assert!(wrong.contains("30s, 10m or 2h"), "{wrong}");
}
