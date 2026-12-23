use gpui_kit::TestAppContext;

use crate::support::{App, tracker};

#[gpui_kit::test]
fn back_and_forward_walk_the_pages_seen(cx: &mut TestAppContext) {
    let memory = tracker();
    memory.file("Fix it");
    let mut app = App::open(&memory, cx);
    app.click("card-MOR-1");
    app.click("back");
    assert!(app.shows("card-MOR-1"));
    app.click("forward");
    assert!(app.shows("send-comment"));
    app.click("crumb-board");
    assert!(app.shows("card-MOR-1"));
}

#[gpui_kit::test]
fn the_sidebar_and_the_properties_can_be_put_away(cx: &mut TestAppContext) {
    let memory = tracker();
    memory.file("Fix it");
    let mut app = App::open(&memory, cx);
    app.click("toggle-sidebar");
    assert!(!app.shows("new-board"));
    assert!(app.shows("new-issue"), "it moves to the top");
    app.click("card-MOR-1");
    app.click("toggle-properties");
    assert!(!app.shows("priority"));
    app.click("toggle-properties");
    assert!(app.shows("priority"));
    app.click("toggle-sidebar");
    assert!(app.shows("new-board"));
}
