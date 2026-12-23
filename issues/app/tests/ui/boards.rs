//! Making a board one's own, and throwing away what came with it.

use gpui_kit::TestAppContext;
use morgan_issues_model::{BoardPatch, Read, Reply};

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
    memory.owner(morgan_issues_model::Write::CreateBoard {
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
