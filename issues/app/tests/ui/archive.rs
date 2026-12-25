//! Setting issues aside and removing them.

use gpui_kit::TestAppContext;
use morgan_issues_model::{IssueKey, Read, Reply};

use crate::support::{App, Memory, tracker};

fn is_gone(memory: &Memory) -> bool {
    matches!(memory.read(Read::Issue(IssueKey(1))), Reply::Failed(_))
}

#[gpui_kit::test]
fn an_issue_is_archived_restored_and_deleted(cx: &mut TestAppContext) {
    let memory = tracker();
    memory.file("Old news");
    let mut app = App::open(&memory, cx);

    app.click("card-MOR-1");
    app.more(3);
    assert!(memory.issue(1).archived);
    assert!(!app.shows("card-MOR-1"));

    app.more(5);
    app.click("restore-1");
    assert!(!memory.issue(1).archived);

    app.click("board-tasks");
    app.click("card-MOR-1");
    app.more(4);
    // A click meant for what was there before does nothing.
    app.click("delete-issue");
    assert!(!is_gone(&memory));
    app.confirm("delete-issue");
    assert!(is_gone(&memory));
}
