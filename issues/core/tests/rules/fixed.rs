//! What the tracker relies on: the done column and the type that makes subtasks.

use crate::support::Tracker;
use morgan_issues_model::{Auth, BoardPatch, Reply, Write};

#[test]
fn the_done_column_and_the_subtask_type_are_renamed_but_never_removed() {
    let mut tracker = Tracker::new();
    for wrong in [
        Write::RemoveColumn {
            board: "tasks".to_owned(),
            column: "done".to_owned(),
            move_to: None,
        },
        Write::RemoveRelationType("subtask-of".to_owned()),
    ] {
        let reply = tracker.write(Auth::Owner, wrong);
        assert!(matches!(reply, Reply::Failed(_)), "{reply:?}");
    }

    tracker.done(
        Auth::Owner,
        Write::RenameRelationType {
            id: "subtask-of".to_owned(),
            name: "Part of".to_owned(),
            inverse: "Has part".to_owned(),
        },
    );
}

#[test]
fn a_new_issue_never_starts_finished() {
    let mut tracker = Tracker::new();
    let finish_in_backlog = Write::EditBoard {
        board: "tasks".to_owned(),
        patch: BoardPatch {
            done: Some("backlog".to_owned()),
            ..BoardPatch::default()
        },
    };
    let remove_backlog = Write::RemoveColumn {
        board: "tasks".to_owned(),
        column: "backlog".to_owned(),
        move_to: None,
    };
    for wrong in [finish_in_backlog, remove_backlog] {
        let reply = tracker.write(Auth::Owner, wrong);
        assert!(matches!(reply, Reply::Failed(_)), "{reply:?}");
    }
}
