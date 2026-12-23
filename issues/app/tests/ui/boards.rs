//! Making a board one's own, and throwing away what came with it.

use gpui_kit::TestAppContext;
use morgan_issues_model::{BoardPatch, Read, Reply, Write};

use crate::support::{App, Memory, tracker};

fn board_names(memory: &Memory) -> Vec<String> {
    let reply = memory.read(Read::Boards);
    let Reply::Boards(boards) = reply else {
        panic!("{reply:?}")
    };
    boards.into_iter().map(|board| board.name).collect()
}

#[gpui_kit::test]
fn the_default_board_is_removed_and_another_made(cx: &mut TestAppContext) {
    let memory = tracker();
    let mut app = App::open(&memory, cx);
    app.click("board-settings");
    app.click("remove-board");
    app.click("remove-now");
    assert_eq!(board_names(&memory), Vec::<String>::new());

    app.click("first-board");
    app.input("Meu fluxo");
    app.click("create-board");
    assert_eq!(board_names(&memory), ["Meu fluxo"]);
    // The new board opens on its settings.
    assert!(app.shows("add-column"));
}

#[gpui_kit::test]
fn columns_are_added_moved_ruled_and_removed(cx: &mut TestAppContext) {
    let memory = tracker();
    memory.file("In todo");
    let mut app = App::open(&memory, cx);
    app.click("board-settings");

    app.click("add-column");
    app.click("lane-new-column");
    app.click("move-left");
    app.click("needs-comment");
    app.click("start-here");
    let board = memory.board("tasks");
    let ids: Vec<_> = board.columns.iter().map(|c| c.id.as_str()).collect();
    assert_eq!(ids, ["todo", "doing", "needs-me", "new-column", "done"]);
    assert!(board.columns[3].requires_comment);
    assert_eq!(board.new_issues_start_in, "new-column");
    app.click("remove-column");
    assert_eq!(memory.board("tasks").columns.len(), 4);

    app.click("lane-todo");
    app.click("remove-column");
    app.click("into-doing");
    assert_eq!(memory.issue(1).column, "doing");
}

#[gpui_kit::test]
fn a_board_with_issues_says_where_they_go(cx: &mut TestAppContext) {
    let memory = tracker();
    memory.file("Keep me");
    memory.owner(Write::CreateBoard {
        name: "Later".into(),
        patch: BoardPatch::default(),
    });
    let mut app = App::open(&memory, cx);
    app.click("board-settings");
    app.click("remove-board");
    app.click("cancel-remove");
    app.click("remove-board");
    app.click("to-later");
    assert_eq!(board_names(&memory), ["Later"]);
    assert_eq!(memory.issue(1).board, "later");
}

#[gpui_kit::test]
fn a_project_is_created_given_to_an_issue_and_removed(cx: &mut TestAppContext) {
    let memory = tracker();
    memory.file("Checkout breaks");
    let mut app = App::open(&memory, cx);

    app.click("new-project");
    app.input("Shop");
    app.click("color-pink");
    app.click("create-project");
    app.click("project-shop");
    assert!(
        app.shows("remove-project"),
        "opens with nothing else changing"
    );
    app.click("board-tasks");

    app.click("card-MOR-1");
    app.click("project");
    app.keys("down down enter");
    assert_eq!(memory.issue(1).project.as_deref(), Some("shop"));

    app.click("project-shop");
    app.click("color-green");
    app.click("remove-project");
    app.click("remove-project-now");
    assert!(!app.shows("project-shop"));
    assert_eq!(memory.issue(1).project, None);
}

#[gpui_kit::test]
fn an_issue_goes_to_another_board_and_its_link_is_copied(cx: &mut TestAppContext) {
    let memory = tracker();
    memory.owner(Write::CreateBoard {
        name: "Later".to_owned(),
        patch: BoardPatch::default(),
    });
    memory.file("Fix it");
    let mut app = App::open(&memory, cx);

    app.click("rules-needs-me");
    app.keys("escape");

    app.click("card-MOR-1");
    app.click("copy-link");
    let copied = app.cx.read_from_clipboard().and_then(|item| item.text());
    assert_eq!(copied.as_deref(), Some("mi://issue/MOR-1"));

    app.click("board");
    app.keys("down enter");
    assert_eq!(memory.issue(1).board, "later");
    assert!(app.shows("column"), "the page follows the issue");
}
