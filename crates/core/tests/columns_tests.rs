mod support;

use morgan_core::{Core, CoreError};
use morgan_protocol::{Board, ColumnPatch, Command, Layout, NoteColor, NoteInit};
use support::{core, me};

fn kanban(core: &mut Core) -> String {
    core.create_board(&me(), "Liquidação", Layout::Taskboard)
        .unwrap()
        .value
        .id
}

fn ids(board: &Board) -> Vec<&str> {
    board
        .columns
        .iter()
        .map(|column| column.id.as_str())
        .collect()
}

fn opened(core: &mut Core, board: &str) -> Board {
    core.open_board(&me(), board).unwrap().board
}

#[test]
fn a_new_kanban_has_maybe_doing_and_done() {
    let (mut core, _) = core();
    let tasks = kanban(&mut core);
    let board = opened(&mut core, &tasks);
    assert_eq!(ids(&board), ["maybe", "doing", "done"]);
    assert_eq!(board.columns[0].name, "Maybe");
    assert!(board.columns[0].is_required() && board.columns[2].is_required());
    assert!(!board.columns[1].is_required());
}

#[test]
fn columns_are_added_where_asked_with_an_id_from_their_name() {
    let (mut core, _) = core();
    let tasks = kanban(&mut core);
    core.add_column(&me(), &tasks, " Code review ", None)
        .unwrap();
    core.add_column(&me(), &tasks, "Backlog", Some(1)).unwrap();
    let again = core
        .add_column(&me(), &tasks, "Code Review!", Some(0))
        .unwrap();
    core.undo(&me(), &again.change.id).unwrap();
    core.add_column(&me(), &tasks, "Code Review!", Some(0))
        .unwrap();
    core.add_column(&me(), &tasks, "✨", Some(99)).unwrap();
    assert_eq!(
        ids(&opened(&mut core, &tasks)),
        [
            "code-review-2",
            "maybe",
            "backlog",
            "doing",
            "done",
            "code-review",
            "column"
        ]
    );
    for name in ["  ", &"x".repeat(41)] {
        assert!(matches!(
            core.add_column(&me(), &tasks, name, None),
            Err(CoreError::Invalid(_))
        ));
    }
    let ideas = core
        .create_board(&me(), "Ideias", Layout::Whiteboard)
        .unwrap()
        .value
        .id;
    assert!(matches!(
        core.add_column(&me(), &ideas, "Doing", None),
        Err(CoreError::Invalid(_))
    ));
    for n in 0..13 {
        core.add_column(&me(), &tasks, &format!("C{n}"), None)
            .unwrap();
    }
    assert!(matches!(
        core.add_column(&me(), &tasks, "One too many", None),
        Err(CoreError::Invalid(_))
    ));
}

#[test]
fn a_column_changes_its_name_color_folding_and_limit() {
    let (mut core, _) = core();
    let tasks = kanban(&mut core);
    let patch = ColumnPatch {
        name: Some("  Talvez ".into()),
        color: Some(Some(NoteColor::Blue)),
        collapsed: Some(true),
        limit: Some(Some(3)),
    };
    let changed = core.update_column(&me(), &tasks, "maybe", patch).unwrap();
    let maybe = &changed.value.columns[0];
    assert_eq!(maybe.name, "Talvez");
    assert_eq!(
        (maybe.color, maybe.collapsed, maybe.limit),
        (Some(NoteColor::Blue), true, Some(3))
    );
    let cleared = ColumnPatch {
        color: Some(None),
        limit: Some(None),
        ..ColumnPatch::default()
    };
    let plain = core.update_column(&me(), &tasks, "maybe", cleared).unwrap();
    let maybe = &plain.value.columns[0];
    assert_eq!(
        (
            maybe.name.as_str(),
            maybe.color,
            maybe.collapsed,
            maybe.limit
        ),
        ("Talvez", None, true, None)
    );
    core.undo(&me(), &plain.change.id).unwrap();
    assert_eq!(opened(&mut core, &tasks).columns[0].limit, Some(3));
    let refused = [
        (
            "maybe",
            ColumnPatch {
                name: Some(" ".into()),
                ..ColumnPatch::default()
            },
        ),
        (
            "maybe",
            ColumnPatch {
                limit: Some(Some(0)),
                ..ColumnPatch::default()
            },
        ),
        ("nope", ColumnPatch::default()),
    ];
    for (column, patch) in refused {
        assert!(matches!(
            core.update_column(&me(), &tasks, column, patch),
            Err(CoreError::Invalid(_))
        ));
    }
}

#[test]
fn columns_move_maybe_and_done_too() {
    let (mut core, _) = core();
    let tasks = kanban(&mut core);
    core.move_column(&me(), &tasks, "maybe", 2).unwrap();
    assert_eq!(ids(&opened(&mut core, &tasks)), ["doing", "done", "maybe"]);
    let moved = core
        .execute(
            &me(),
            Command::MoveColumn {
                board: tasks.clone(),
                column: "done".into(),
                index: 0,
            },
        )
        .unwrap();
    assert_eq!(moved["value"]["columns"][0]["id"], "done");
    assert!(matches!(
        core.move_column(&me(), &tasks, "nope", 0),
        Err(CoreError::Invalid(_))
    ));
}

#[test]
fn a_removed_column_sends_its_cards_to_the_bottom_of_another_in_one_change() {
    let (mut core, _) = core();
    let tasks = kanban(&mut core);
    for (text, column) in [("A", "doing"), ("B", "doing"), ("C", "maybe")] {
        core.create_note(
            &me(),
            &tasks,
            NoteInit {
                text: text.into(),
                column: Some(column.into()),
                ..Default::default()
            },
        )
        .unwrap();
    }
    let removed = core.remove_column(&me(), &tasks, "doing", None).unwrap();
    assert_eq!(ids(&removed.value), ["maybe", "done"]);
    assert_eq!(texts(&mut core, &tasks, "maybe"), ["C", "B", "A"]);
    core.undo(&me(), &removed.change.id).unwrap();
    assert_eq!(ids(&opened(&mut core, &tasks)), ["maybe", "doing", "done"]);
    assert_eq!(texts(&mut core, &tasks, "doing"), ["B", "A"]);
    core.remove_column(&me(), &tasks, "doing", Some("done"))
        .unwrap();
    assert_eq!(texts(&mut core, &tasks, "done"), ["B", "A"]);
    core.add_column(&me(), &tasks, "Review", None).unwrap();
    let refused = [
        ("maybe", None),
        ("done", Some("maybe")),
        ("review", Some("review")),
        ("review", Some("nope")),
        ("nope", None),
    ];
    for (column, to) in refused {
        assert!(matches!(
            core.remove_column(&me(), &tasks, column, to),
            Err(CoreError::Invalid(_))
        ));
    }
    let through = core.execute(
        &me(),
        Command::RemoveColumn {
            board: tasks.clone(),
            column: "review".into(),
            to: None,
        },
    );
    assert!(through.is_ok());
}

/// The texts of a column's cards, top first.
fn texts(core: &mut Core, board: &str, column: &str) -> Vec<String> {
    let mut cards: Vec<_> = core
        .open_board(&me(), board)
        .unwrap()
        .notes
        .into_iter()
        .filter(|note| note.column.as_deref() == Some(column))
        .collect();
    cards.sort_by(|a, b| a.order.cmp(&b.order));
    cards.into_iter().map(|note| note.text).collect()
}
