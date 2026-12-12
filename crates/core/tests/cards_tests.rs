mod support;

use morgan_core::{Core, CoreError};
use morgan_protocol::{Command, Layout, Note, NoteInit, NotePatch};
use support::{claude, core, gemini, holding, me};

fn board(core: &mut Core, layout: Layout) -> String {
    core.create_board(&me(), "Liquidação", layout)
        .unwrap()
        .value
        .id
}

fn card(core: &mut Core, board: &str, text: &str, column: Option<&str>) -> Note {
    core.create_note(
        &me(),
        board,
        NoteInit {
            text: text.into(),
            column: column.map(str::to_owned),
            ..Default::default()
        },
    )
    .unwrap()
    .value
}

/// The texts of a column's cards, top first.
fn column(core: &mut Core, board: &str, column: &str) -> Vec<String> {
    let mut cards: Vec<Note> = core
        .open_board(&me(), board)
        .unwrap()
        .notes
        .into_iter()
        .filter(|note| note.column.as_deref() == Some(column))
        .collect();
    cards.sort_by(|a, b| a.order.cmp(&b.order));
    cards.into_iter().map(|note| note.text).collect()
}

#[test]
fn new_cards_go_to_the_top_of_their_column() {
    let (mut core, _) = core();
    let tasks = board(&mut core, Layout::Taskboard);
    card(&mut core, &tasks, "Newsletter", None);
    card(&mut core, &tasks, "Página de presentes", None);
    card(&mut core, &tasks, "Confirmar estoque", Some("doing"));
    assert_eq!(
        column(&mut core, &tasks, "maybe"),
        ["Página de presentes", "Newsletter"]
    );
    assert_eq!(column(&mut core, &tasks, "doing"), ["Confirmar estoque"]);
    let unknown = core.create_note(
        &me(),
        &tasks,
        NoteInit {
            column: Some("nope".into()),
            ..Default::default()
        },
    );
    assert!(matches!(unknown, Err(CoreError::Invalid(_))));
    let notes = board(&mut core, Layout::Whiteboard);
    let loose = core.create_note(
        &me(),
        &notes,
        NoteInit {
            column: Some("maybe".into()),
            ..Default::default()
        },
    );
    assert!(matches!(loose, Err(CoreError::Invalid(_))));
}

#[test]
fn cards_move_between_columns_and_within_one() {
    let (mut core, _) = core();
    let tasks = board(&mut core, Layout::Taskboard);
    let a = card(&mut core, &tasks, "A", None);
    card(&mut core, &tasks, "B", None);
    card(&mut core, &tasks, "C", None);
    let moved = core.move_note(&me(), &a.id, "maybe", Some(1)).unwrap();
    assert_eq!(column(&mut core, &tasks, "maybe"), ["C", "A", "B"]);
    core.move_note(&me(), &a.id, "done", None).unwrap();
    assert_eq!(column(&mut core, &tasks, "done"), ["A"]);
    core.move_note(&me(), &a.id, "maybe", Some(99)).unwrap();
    assert_eq!(column(&mut core, &tasks, "maybe"), ["C", "B", "A"]);
    core.undo(&me(), &moved.change.id).unwrap();
    assert!(matches!(
        core.move_note(&me(), &a.id, "nope", None),
        Err(CoreError::Invalid(_))
    ));
    let notes = board(&mut core, Layout::Whiteboard);
    let loose = core
        .create_note(&me(), &notes, NoteInit::default())
        .unwrap()
        .value;
    assert!(matches!(
        core.move_note(&me(), &loose.id, "maybe", None),
        Err(CoreError::Invalid(_))
    ));
}

#[test]
fn a_sent_note_leaves_its_whiteboard_and_comes_back_with_one_undo() {
    let (mut core, events) = core();
    let ideas = board(&mut core, Layout::Whiteboard);
    let tasks = board(&mut core, Layout::Taskboard);
    card(&mut core, &tasks, "Newsletter", None);
    let note = core
        .create_note(
            &me(),
            &ideas,
            NoteInit {
                text: "Testar frete grátis".into(),
                x: 40.0,
                ..Default::default()
            },
        )
        .unwrap()
        .value;
    let other = core
        .create_note(&me(), &ideas, NoteInit::default())
        .unwrap()
        .value;
    core.create_line(&me(), &ideas, &note.id, &other.id)
        .unwrap();
    events.take();

    let sent = core.send_note(&me(), &note.id, &tasks).unwrap();
    assert_eq!(sent.value.board_id, tasks);
    assert_eq!(sent.value.origin_board_id.as_deref(), Some(ideas.as_str()));
    assert_eq!(
        column(&mut core, &tasks, "maybe"),
        ["Testar frete grátis", "Newsletter"]
    );
    let left = core.open_board(&me(), &ideas).unwrap();
    assert_eq!((left.notes.len(), left.lines.len()), (1, 0));
    let event = events.take().pop().unwrap();
    assert_eq!(event.boards.len(), 2);

    let undone = core.undo(&me(), &sent.change.id).unwrap();
    assert_eq!(undone.value.boards.len(), 2);
    let back = core.open_board(&me(), &ideas).unwrap();
    assert_eq!((back.notes.len(), back.lines.len()), (2, 1));
    let restored = back.notes.iter().find(|n| n.id == note.id).unwrap();
    assert_eq!((restored.column.as_deref(), restored.x), (None, 40.0));
    assert_eq!(column(&mut core, &tasks, "maybe"), ["Newsletter"]);
    assert_eq!(events.take().pop().unwrap().boards.len(), 2);
}

#[test]
fn a_note_goes_only_from_a_whiteboard_to_a_taskboard() {
    let (mut core, _) = core();
    let ideas = board(&mut core, Layout::Whiteboard);
    let more = board(&mut core, Layout::Whiteboard);
    let tasks = board(&mut core, Layout::Taskboard);
    let note = core
        .create_note(&me(), &ideas, NoteInit::default())
        .unwrap()
        .value;
    let task = card(&mut core, &tasks, "A", None);
    for (id, to) in [(&note.id, &more), (&task.id, &tasks)] {
        assert!(matches!(
            core.send_note(&me(), id, to),
            Err(CoreError::Invalid(_))
        ));
    }
}

#[test]
fn an_agent_sends_with_the_whiteboards_token_unless_another_holds_the_note() {
    let (mut core, _) = core();
    let ideas = board(&mut core, Layout::Whiteboard);
    let tasks = board(&mut core, Layout::Taskboard);
    let note = core
        .create_note(&me(), &ideas, NoteInit::default())
        .unwrap()
        .value;
    let claude = holding(&mut core, &claude(), &ideas);
    let token = core
        .acquire_token(&gemini(), &ideas, std::slice::from_ref(&note.id))
        .unwrap();
    let gemini = gemini().with_token(Some(token.token));
    assert!(matches!(
        core.send_note(&claude, &note.id, &tasks),
        Err(CoreError::Locked(_))
    ));
    core.release_token(&gemini, gemini.token.as_deref().unwrap());
    holding(&mut core, &gemini, &tasks);
    let sent = core.send_note(&claude, &note.id, &tasks).unwrap();
    assert!(sent.change.work.is_some());
    let on_tasks = holding(&mut core, &gemini, &tasks);
    let patch = NotePatch {
        text: Some("Testar frete grátis".into()),
        ..NotePatch::default()
    };
    let held = core.update_note(&on_tasks, &note.id, patch);
    assert!(
        matches!(held, Err(CoreError::Locked(_))),
        "the claim follows the note"
    );
    let moved = core.execute(
        &claude,
        Command::MoveNote {
            note: note.id.clone(),
            column: "done".into(),
            index: None,
        },
    );
    assert!(matches!(moved, Err(CoreError::Invalid(_))));
}

#[test]
fn columns_can_be_renamed() {
    let (mut core, _) = core();
    let tasks = board(&mut core, Layout::Taskboard);
    let renamed = core
        .rename_column(&me(), &tasks, "later", "  Não agora ")
        .unwrap();
    assert_eq!(renamed.value.columns[3].name, "Não agora");
    let board = core.open_board(&me(), &tasks).unwrap().board;
    assert_eq!(board.columns[3].name, "Não agora");
    for (column, name) in [("later", " "), ("nope", "X")] {
        assert!(matches!(
            core.rename_column(&me(), &tasks, column, name),
            Err(CoreError::Invalid(_))
        ));
    }
    let undone = core.undo(&me(), &renamed.change.id).unwrap();
    assert_eq!(undone.value.boards, std::slice::from_ref(&tasks));
    let board = core.open_board(&me(), &tasks).unwrap().board;
    assert_eq!(board.columns[3].name, "Depois");
}
