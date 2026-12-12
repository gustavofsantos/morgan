mod support;

use morgan_core::CoreError;
use morgan_protocol::{Command, Item, Layout, NoteColor, NoteInit, NotePatch};
use support::{claude, core, holding, me};

fn board(core: &mut morgan_core::Core) -> String {
    core.create_board(&me(), "Checkout", Layout::Whiteboard)
        .unwrap()
        .value
        .id
}

fn note(core: &mut morgan_core::Core, board: &str, text: &str) -> morgan_protocol::Note {
    core.create_note(
        &me(),
        board,
        NoteInit {
            text: text.into(),
            x: 10.0,
            y: 20.0,
            ..Default::default()
        },
    )
    .unwrap()
    .value
}

#[test]
fn notes_get_defaults_and_stack_up() {
    let (mut core, events) = core();
    let board = board(&mut core);
    let first = note(&mut core, &board, "Checklist de lançamento");
    let second = note(&mut core, &board, "Descrições de produtos");
    assert_eq!(first.color, NoteColor::Yellow);
    assert_eq!((first.w, first.h), (260.0, 64.0));
    assert!(second.z > first.z);
    let claude = holding(&mut core, &claude(), &board);
    let by_agent = core
        .create_note(&claude, &board, NoteInit::default())
        .unwrap()
        .value;
    assert_eq!(by_agent.color, NoteColor::Blue);
    let content = core.open_board(&me(), &board).unwrap();
    assert_eq!(content.notes.len(), 3);
    assert_eq!(events.take().len(), 4);
}

#[test]
fn notes_are_updated_field_by_field() {
    let (mut core, _) = core();
    let board = board(&mut core);
    let created = note(&mut core, &board, "Política");
    let moved = core
        .update_note(
            &me(),
            &created.id,
            NotePatch {
                x: Some(100.0),
                text: Some("Política de devoluções".into()),
                color: Some(NoteColor::Green),
                w: Some(300.0),
                h: Some(200.0),
                z: Some(9.0),
                ..Default::default()
            },
        )
        .unwrap();
    assert_eq!(moved.value.x, 100.0);
    assert_eq!(moved.value.y, 20.0);
    let claude = holding(&mut core, &claude(), &board);
    let recolored = core
        .update_note(
            &claude,
            &created.id,
            NotePatch {
                color: Some(NoteColor::Pink),
                ..Default::default()
            },
        )
        .unwrap();
    let undo = core.undo(&me(), &moved.change.id).unwrap();
    assert_eq!(undo.value.skipped, vec![created.address.clone()]);
    let Item::Note(now) = core.read(&me(), &created.address).unwrap() else {
        panic!()
    };
    assert_eq!(now.text, "Política");
    assert_eq!(now.x, 10.0);
    assert_eq!(now.color, NoteColor::Pink);
    assert_eq!(recolored.change.connection.as_deref(), Some("conn-1"));
}

#[test]
fn bad_notes_are_refused() {
    let (mut core, _) = core();
    let board = board(&mut core);
    let created = note(&mut core, &board, "a");
    let bad = [
        NotePatch {
            w: Some(10.0),
            ..Default::default()
        },
        NotePatch {
            x: Some(f64::NAN),
            ..Default::default()
        },
        NotePatch {
            text: Some("x".repeat(20_001)),
            ..Default::default()
        },
    ];
    for patch in bad {
        assert!(matches!(
            core.update_note(&me(), &created.id, patch),
            Err(CoreError::Invalid(_))
        ));
    }
    assert!(
        core.create_note(&me(), "nope", NoteInit::default())
            .is_err()
    );
    let nan = NoteInit {
        y: f64::INFINITY,
        ..Default::default()
    };
    assert!(core.create_note(&me(), &board, nan).is_err());
    let small = NoteInit {
        h: Some(1.0),
        ..Default::default()
    };
    assert!(core.create_note(&me(), &board, small).is_err());
    let unchanged = core
        .update_note(&me(), &created.id, NotePatch::default())
        .unwrap();
    assert!(core.undo(&me(), &unchanged.change.id).is_err());
}

#[test]
fn lines_join_notes_of_one_board_and_hide_with_them() {
    let (mut core, _) = core();
    let board = board(&mut core);
    let other = core
        .create_board(&me(), "Outro", Layout::Whiteboard)
        .unwrap()
        .value
        .id;
    let a = note(&mut core, &board, "a");
    let b = note(&mut core, &board, "b");
    let c = note(&mut core, &other, "c");
    let line = core.create_line(&me(), &board, &a.id, &b.id).unwrap().value;
    assert_eq!(line.address, format!("morgan://line/{}", line.id));
    assert!(core.create_line(&me(), &board, &a.id, &a.id).is_err());
    assert!(core.create_line(&me(), &board, &a.id, &c.id).is_err());
    assert_eq!(core.open_board(&me(), &board).unwrap().lines.len(), 1);

    let archived = core.archive(&me(), &a.address).unwrap();
    let Item::Note(gone) = archived.value else {
        panic!()
    };
    assert!(gone.archived_at.is_some());
    let content = core.open_board(&me(), &board).unwrap();
    assert_eq!((content.notes.len(), content.lines.len()), (1, 0));
    assert!(
        core.update_note(&me(), &a.id, NotePatch::default())
            .is_err()
    );
    core.undo(&me(), &archived.change.id).unwrap();
    assert_eq!(core.open_board(&me(), &board).unwrap().lines.len(), 1);

    let line_gone = core.archive(&me(), &line.address).unwrap();
    assert!(matches!(line_gone.value, Item::Line(_)));
    let Item::Line(read) = core.read(&me(), &line.address).unwrap() else {
        panic!()
    };
    assert!(read.archived_at.is_some());
    let Item::Change(change) = core.read(&me(), &line_gone.change.address).unwrap() else {
        panic!()
    };
    assert_eq!(change.id, line_gone.change.id);
}

#[test]
fn notes_through_commands() {
    let (mut core, _) = core();
    let board = board(&mut core);
    let a = note(&mut core, &board, "a");
    let b = note(&mut core, &board, "b");
    let patch = NotePatch {
        text: Some("A".into()),
        ..Default::default()
    };
    core.execute(
        &me(),
        Command::UpdateNote {
            note: a.id.clone(),
            patch,
        },
    )
    .unwrap();
    let line = core
        .execute(
            &me(),
            Command::CreateLine {
                board: board.clone(),
                from: a.id,
                to: b.id,
            },
        )
        .unwrap();
    let uri = line["value"]["address"].as_str().unwrap().to_owned();
    core.execute(&me(), Command::Archive { uri }).unwrap();
    let error = core
        .execute(&me(), Command::Read { uri: "bad".into() })
        .unwrap_err();
    assert_eq!(error.body().code, morgan_protocol::ErrorCode::Invalid);
}
