//! An agent working only through `mi`, with the real binary and the daemon it starts.
#![expect(clippy::unwrap_used, reason = "test helpers fail by panicking")]

use std::path::Path;
use std::process::Command;

use tempfile::TempDir;

struct Mi(TempDir);

impl Mi {
    fn new() -> Self {
        Self(tempfile::tempdir().unwrap())
    }

    fn dir(&self) -> &Path {
        self.0.path()
    }

    /// Runs `mi` and gives whether it succeeded and what it wrote.
    fn run(&self, line: &[&str]) -> (bool, String) {
        let output = Command::new(env!("CARGO_BIN_EXE_mi"))
            .args(line)
            .env("MORGAN_ISSUES_HOME", self.dir())
            .output()
            .unwrap();
        let text = [output.stdout, output.stderr].concat();
        (output.status.success(), String::from_utf8(text).unwrap())
    }

    fn ok(&self, line: &[&str]) -> String {
        let (ok, text) = self.run(line);
        assert!(ok, "{line:?}: {text}");
        text
    }

    fn refused(&self, line: &[&str]) -> String {
        let (ok, text) = self.run(line);
        assert!(!ok, "{line:?}: {text}");
        text
    }

    fn token(&self, name: &str, target: &str) -> String {
        let text = self.ok(&["token", "request", "--name", name, target]);
        let first = text.lines().next().unwrap();
        first.strip_prefix("token: ").unwrap().to_owned()
    }
}

impl Drop for Mi {
    fn drop(&mut self) {
        self.run(&["daemon", "stop"]);
    }
}

#[test]
fn an_agent_creates_comments_and_moves_an_issue() {
    let mi = Mi::new();
    assert!(mi.ok(&["board", "list"]).starts_with("tasks (Tasks)"));
    let refusal = mi.refused(&["issue", "create", "--title", "Fix arrows"]);
    assert!(refusal.contains("✗ writing needs a token"), "{refusal}");

    let token = mi.token("arrow-fixer", "mi://board/tasks");
    let created = mi.ok(&[
        "issue",
        "create",
        "--token",
        &token,
        "--title",
        "Fix arrows",
        "--description",
        "They point **nowhere**.",
        "--priority",
        "high",
    ]);
    assert_eq!(created, "✓ MOR-1 is in tasks > todo\n");
    let said = mi.ok(&["issue", "comment", "MOR-1", "Found it.", "--token", &token]);
    assert_eq!(said, "✓ Comment added by arrow-fixer\n");
    let done = mi.refused(&["issue", "move", "MOR-1", "done", "--token", &token]);
    assert!(done.contains("only the owner"), "{done}");
    let moved = mi.ok(&[
        "issue",
        "move",
        "MOR-1",
        "needs-me",
        "--token",
        &token,
        "--comment",
        "Which one?",
        "--answer",
        "The first",
        "--answer",
        "The second",
    ]);
    assert_eq!(moved, "✓ MOR-1 is in Needs me\n");

    let shown = mi.ok(&["issue", "show", "MOR-1"]);
    for part in [
        "MOR-1 Fix arrows",
        "column: needs-me",
        "answers offered: The first | The second",
        "priority: high",
        "held_by: arrow-fixer",
        "They point **nowhere**.",
        "- arrow-fixer: Which one?",
        "- arrow-fixer: moved from todo to needs-me",
    ] {
        assert!(shown.contains(part), "{part} not in {shown}");
    }
    let board = mi.ok(&["board", "show", "tasks"]);
    assert!(board.contains("  - MOR-1 Fix arrows [high] held_by: arrow-fixer"));
    assert!(board.contains("  agents_can_move_here: false"));
    assert!(
        mi.ok(&["issue", "search", "arrows"])
            .contains("(tasks/needs-me)")
    );
    assert_eq!(mi.ok(&["issue", "search", "dead letter"]), "no matches\n");

    mi.ok(&["token", "release", &token]);
    assert!(!mi.ok(&["issue", "show", "MOR-1"]).contains("held_by"));
}

#[test]
fn json_answers_and_missing_things_are_said_plainly() {
    let mi = Mi::new();
    assert_eq!(mi.ok(&["daemon", "stop"]), "✓ No daemon is running.\n");
    let boards = mi.ok(&["board", "list", "--json"]);
    let value: serde_json::Value = serde_json::from_str(&boards).unwrap();
    assert_eq!(value["boards"][0]["id"], "tasks");
    assert!(
        mi.refused(&["issue", "show", "MOR-9"])
            .contains("no issue MOR-9")
    );
    let anonymous = mi.refused(&["token", "request", "tasks"]);
    assert!(anonymous.contains("Say who you are"), "{anonymous}");
    assert!(mi.ok(&["--help"]).contains("mi token request"));
}

#[test]
fn an_agent_ties_two_issues_with_the_words_listed() {
    let mi = Mi::new();
    let words = mi.ok(&["relation", "list"]);
    assert!(
        words.contains("depends-on (Depends on) / blocks (Blocks)"),
        "{words}"
    );
    let token = mi.token("planner", "tasks");
    for title in ["First", "Second"] {
        mi.ok(&["issue", "create", "--token", &token, "--title", title]);
    }
    mi.ok(&[
        "issue",
        "relate",
        "MOR-2",
        "depends-on",
        "MOR-1",
        "--token",
        &token,
    ]);
    let shown = mi.ok(&["issue", "show", "MOR-1"]);
    assert!(shown.contains("- blocks MOR-2 (todo): Second"), "{shown}");
    mi.ok(&[
        "issue", "unrelate", "MOR-1", "blocks", "MOR-2", "--token", &token,
    ]);
    assert!(!mi.ok(&["issue", "show", "MOR-1"]).contains("relations:"));
}

#[test]
fn an_agent_reads_projects_and_edits_an_issue() {
    let mi = Mi::new();
    assert_eq!(mi.ok(&["project", "list"]), "no projects\n");
    let token = mi.token("sorter", "tasks");
    mi.ok(&["issue", "create", "--token", &token, "--title", "First"]);
    mi.ok(&[
        "issue",
        "edit",
        "MOR-1",
        "--title",
        "Better",
        "--priority",
        "low",
        "--token",
        &token,
    ]);
    let shown = mi.ok(&["issue", "show", "MOR-1"]);
    assert!(shown.contains("MOR-1 Better\n"), "{shown}");
    assert!(shown.contains("priority: low"), "{shown}");
    let refusal = mi.refused(&[
        "issue",
        "edit",
        "MOR-1",
        "--project",
        "web",
        "--token",
        &token,
    ]);
    assert!(refusal.contains("mi project list"), "{refusal}");
}
