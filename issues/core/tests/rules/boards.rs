//! Boards and columns belong to the owner.

use crate::support::{Tracker, issue, moving, refused};
use morgan_issues_model::{
    Auth, BoardPatch, BoardView, ColumnPatch, Command, ErrorCode, Read, Reply, Write,
};

fn show(tracker: &mut Tracker) -> BoardView {
    let reply = tracker.0.run(Command::Read(Read::Board("tasks".into())));
    let Reply::Board(board) = reply else {
        panic!("{reply:?}")
    };
    board
}

fn columns(tracker: &mut Tracker) -> Vec<String> {
    show(tracker).columns.into_iter().map(|c| c.id).collect()
}

fn remove(column: &str, move_to: Option<&str>) -> Write {
    Write::RemoveColumn {
        board: "tasks".into(),
        column: column.into(),
        move_to: move_to.map(str::to_owned),
    }
}

#[test]
fn a_new_board_has_a_backlog_a_done_column_and_three_between() {
    let mut tracker = Tracker::new();
    assert_eq!(
        columns(&mut tracker),
        ["backlog", "todo", "doing", "needs-me", "done"]
    );
    tracker.board("Tasks");
    let reply = tracker.0.run(Command::Read(Read::Boards));
    let Reply::Boards(boards) = reply else {
        panic!("{reply:?}")
    };
    assert_eq!(boards[1].id, "tasks-2");
}

#[test]
fn an_agent_changes_no_board_or_column() {
    let mut tracker = Tracker::new();
    let token = tracker.token("x", "tasks");
    let writes = [
        Write::CreateBoard {
            name: "Mine".into(),
            patch: BoardPatch::default(),
        },
        Write::EditBoard {
            board: "tasks".into(),
            patch: BoardPatch::default(),
        },
        Write::AddColumn {
            board: "tasks".into(),
            name: "Mine".into(),
            patch: ColumnPatch::default(),
        },
        Write::EditColumn {
            board: "tasks".into(),
            column: "todo".into(),
            patch: ColumnPatch::default(),
        },
        remove("todo", None),
        Write::RemoveBoard {
            board: "tasks".into(),
            move_to: None,
        },
    ];
    for write in writes {
        let reply = tracker.write(token.clone(), write);
        assert_eq!(refused(&reply).0, ErrorCode::Denied);
    }
}

#[test]
fn a_column_gets_rules_and_a_place() {
    let mut tracker = Tracker::new();
    let patch = ColumnPatch {
        purpose: Some("A second look.".into()),
        enter_when: Some("The work is ready.".into()),
        leave_when: Some("It was read.".into()),
        requires_comment: Some(true),
        position: Some(2),
        ..ColumnPatch::default()
    };
    let add = Write::AddColumn {
        board: "tasks".into(),
        name: "Review".into(),
        patch,
    };
    tracker.done(Auth::Owner, add);
    assert_eq!(
        columns(&mut tracker),
        ["backlog", "todo", "review", "doing", "needs-me", "done"]
    );
    let review = show(&mut tracker).columns.remove(2);
    assert!(review.requires_comment);
    assert_eq!(review.purpose, "A second look.");

    let rename = ColumnPatch {
        name: Some("Read".into()),
        agents_can_move_here: Some(false),
        position: Some(99),
        ..ColumnPatch::default()
    };
    let edit = Write::EditColumn {
        board: "tasks".into(),
        column: "review".into(),
        patch: rename,
    };
    tracker.done(Auth::Owner, edit);
    assert_eq!(columns(&mut tracker).last().unwrap(), "review");
}

#[test]
fn removing_a_column_with_issues_asks_where_they_go() {
    let mut tracker = Tracker::new();
    let key = tracker.file(Auth::Owner, "One");
    tracker.done(Auth::Owner, moving(key, "todo", None));
    let reply = tracker.write(Auth::Owner, remove("todo", None));
    assert!(refused(&reply).1.contains("--move-to"));
    let reply = tracker.write(Auth::Owner, remove("todo", Some("todo")));
    assert_eq!(refused(&reply).0, ErrorCode::NotFound);

    tracker.done(Auth::Owner, remove("todo", Some("doing")));
    assert_eq!(tracker.show(key).column, "doing");
}

#[test]
fn a_board_keeps_at_most_twelve_columns_and_a_real_intake() {
    let mut tracker = Tracker::new();
    let add = || Write::AddColumn {
        board: "tasks".into(),
        name: "More".into(),
        patch: ColumnPatch::default(),
    };
    for _ in 0..7 {
        tracker.done(Auth::Owner, add());
    }
    let reply = tracker.write(Auth::Owner, add());
    assert_eq!(refused(&reply).0, ErrorCode::Invalid);

    let edit = |done: &str| Write::EditBoard {
        board: "tasks".into(),
        patch: BoardPatch {
            name: Some("Ship".into()),
            done: Some(done.into()),
            ..BoardPatch::default()
        },
    };
    let reply = tracker.write(Auth::Owner, edit("nowhere"));
    assert_eq!(refused(&reply).0, ErrorCode::NotFound);
    tracker.done(Auth::Owner, edit("doing"));
    assert_eq!(show(&mut tracker).name, "Ship");
}

fn remove_board(board: &str, move_to: Option<&str>) -> Write {
    Write::RemoveBoard {
        board: board.into(),
        move_to: move_to.map(str::to_owned),
    }
}

#[test]
fn everything_a_new_tracker_has_can_be_thrown_away() {
    let mut tracker = Tracker::new();
    tracker.done(Auth::Owner, remove_board("tasks", None));
    let reply = tracker.write(Auth::Owner, issue("Nowhere to go"));
    assert!(refused(&reply).1.contains("no board yet"));

    tracker.board("My way");
    let key = tracker.file(Auth::Owner, "One");
    assert_eq!(tracker.show(key).board, "my-way");
}

#[test]
fn a_removed_board_sends_its_issues_to_another() {
    let mut tracker = Tracker::new();
    let key = tracker.file(Auth::Owner, "One");
    tracker.board("Later");
    for move_to in [None, Some("tasks")] {
        let reply = tracker.write(Auth::Owner, remove_board("tasks", move_to));
        assert!(refused(&reply).1.contains("--move-to"));
    }
    let reply = tracker.write(Auth::Owner, remove_board("tasks", Some("nowhere")));
    assert_eq!(refused(&reply).0, ErrorCode::NotFound);

    tracker.done(Auth::Owner, remove_board("tasks", Some("later")));
    let view = tracker.show(key);
    assert_eq!(
        (view.board.as_str(), view.column.as_str()),
        ("later", "backlog")
    );
}

#[test]
fn removing_a_column_moves_only_what_was_in_it_on_that_board() {
    let mut tracker = Tracker::new();
    tracker.board("Ideas");
    let on = |tracker: &mut Tracker, board: &str, column: &str| {
        let draft = morgan_issues_model::IssueDraft {
            board: Some(board.into()),
            title: "Work".into(),
            ..Default::default()
        };
        let made = tracker.done(Auth::Owner, Write::CreateIssue(draft));
        let key = made.split(' ').next().unwrap().parse().unwrap();
        tracker.done(Auth::Owner, moving(key, column, None));
        key
    };
    let moved = on(&mut tracker, "tasks", "doing");
    let beside = on(&mut tracker, "tasks", "todo");
    let elsewhere = on(&mut tracker, "ideas", "doing");

    tracker.done(Auth::Owner, remove("doing", Some("done")));

    assert_eq!(tracker.show(moved).column, "done");
    assert_eq!(tracker.show(beside).column, "todo");
    assert_eq!(tracker.show(elsewhere).column, "doing");
}
