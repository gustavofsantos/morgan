//! Closing the window and opening it again.

use gpui_kit::TestAppContext;

use crate::support::{App, Memory, tracker};

fn kept(memory: &Memory) -> Option<String> {
    morgan_issues_app::Backend::recall(memory)
}

#[gpui_kit::test]
fn a_first_run_opens_on_the_board(cx: &mut TestAppContext) {
    let memory = tracker();
    memory.file("Fix it");
    let mut app = App::open(&memory, cx);
    assert!(app.shows("card-MOR-1"));
}

#[gpui_kit::test]
fn the_board_opens_as_it_was_left(cx: &mut TestAppContext) {
    let memory = tracker();
    memory.file("Fix it");
    let mut app = App::open(&memory, cx);
    app.more(2);
    app.click("group-backlog");
    app.click("toggle-sidebar");
    app.click("filter");
    app.click("only-column-0");
    app.close();

    let mut app = App::open(&memory, cx);
    assert!(!app.shows("new-board"), "the sidebar stays away");
    assert!(app.shows("clear-filter"), "the filter stays");
    assert!(!app.shows("row-MOR-1"), "the column stays folded");
    app.click("group-backlog");
    assert!(app.shows("row-MOR-1"));
}

#[gpui_kit::test]
fn an_open_issue_opens_again_with_its_sides_as_chosen(cx: &mut TestAppContext) {
    let memory = tracker();
    memory.file("Fix it");
    let mut app = App::open(&memory, cx);
    app.click("card-MOR-1");
    app.click("toggle-properties");
    app.click("activity-history");
    app.close();

    let mut app = App::open(&memory, cx);
    assert!(app.shows("crumb-board"));
    assert!(!app.shows("priority"), "the properties stay away");
    assert!(!app.shows("send-comment"), "history has no composer");
}

#[gpui_kit::test]
fn what_is_gone_is_not_asked_for(cx: &mut TestAppContext) {
    let memory = tracker();
    memory.file("Fix it");
    let text = r#"{"screen":{"Issue":99},"board":"gone","filter":{"columns":["gone"],"projects":["gone"]}}"#;
    morgan_issues_app::Backend::remember(memory.as_ref(), text).unwrap();
    let mut app = App::open(&memory, cx);
    assert!(app.shows("card-MOR-1"));
    assert!(!app.shows("clear-filter"));
    assert!(!kept(&memory).unwrap().contains("gone"));
}

#[gpui_kit::test]
fn what_cannot_be_read_is_a_first_run(cx: &mut TestAppContext) {
    let memory = tracker();
    memory.file("Fix it");
    morgan_issues_app::Backend::remember(memory.as_ref(), "{").unwrap();
    let mut app = App::open(&memory, cx);
    assert!(app.shows("card-MOR-1"));
}
