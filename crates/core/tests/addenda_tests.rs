mod support;

use morgan_core::{Core, CoreError};
use morgan_protocol::{
    Addendum, Address, Author, ErrorCode, Item, Layout, Note, NoteInit, NotePatch,
};
use support::{claude, core, gemini, holding, me};

fn board(core: &mut Core, layout: Layout) -> String {
    core.create_board(&me(), "Verão", layout).unwrap().value.id
}

fn note(core: &mut Core, board: &str, text: &str) -> String {
    let init = NoteInit {
        text: text.into(),
        ..NoteInit::default()
    };
    core.create_note(&me(), board, init).unwrap().value.id
}

fn read_note(core: &mut Core, id: &str) -> Note {
    match core.read(&me(), &Address::note(id)).unwrap() {
        Item::Note(note) => note,
        other => panic!("expected a note, got {other:?}"),
    }
}

fn texts(note: &Note) -> Vec<&str> {
    note.addenda.iter().map(|a| a.text.as_str()).collect()
}

#[test]
fn an_addendum_joins_its_note_without_changing_its_text() {
    let (mut core, events) = core();
    let wall = board(&mut core, Layout::Whiteboard);
    let id = note(&mut core, &wall, "Política de devoluções");
    events.take();
    let added = core
        .add_addendum(&me(), &id, "  branch feat/trocas \n")
        .unwrap();
    assert_eq!(added.value.text, "branch feat/trocas");
    assert_eq!(added.value.address, Address::addendum(&added.value.id));
    assert_eq!(added.value.board_id, wall);
    assert_eq!(added.value.author, Author::Person);
    let event = events.take().pop().unwrap();
    assert_eq!(event.addenda, vec![added.value.id.clone()]);
    assert!(
        event.notes.is_empty(),
        "an addendum does not write its note"
    );
    core.add_addendum(&me(), &id, "PR #12").unwrap();
    let read = read_note(&mut core, &id);
    assert_eq!(read.text, "Política de devoluções");
    assert_eq!(texts(&read), ["branch feat/trocas", "PR #12"]);
    let content = core.open_board(&me(), &wall).unwrap();
    assert_eq!(texts(&content.notes[0]), ["branch feat/trocas", "PR #12"]);
    // Editing the note keeps its addenda, which never enter the note's own record.
    let patch = NotePatch {
        text: Some("Política de trocas".into()),
        ..NotePatch::default()
    };
    core.update_note(&me(), &id, patch).unwrap();
    assert_eq!(read_note(&mut core, &id).addenda.len(), 2);
}

#[test]
fn an_addendum_has_from_1_to_2000_characters() {
    let (mut core, _) = core();
    let wall = board(&mut core, Layout::Whiteboard);
    let id = note(&mut core, &wall, "Nota");
    for text in ["", "   \n", &"a".repeat(2001)] {
        assert!(matches!(
            core.add_addendum(&me(), &id, text),
            Err(CoreError::Invalid(_))
        ));
    }
    assert!(core.add_addendum(&me(), &id, &"a".repeat(2000)).is_ok());
    assert!(matches!(
        core.add_addendum(&me(), "missing", "x"),
        Err(CoreError::NotFound(_))
    ));
}

#[test]
fn undo_takes_an_addendum_back_and_brings_a_removed_one_back() {
    let (mut core, _) = core();
    let wall = board(&mut core, Layout::Whiteboard);
    let id = note(&mut core, &wall, "Nota");
    let added = core.add_addendum(&me(), &id, "um").unwrap();
    core.undo(&me(), &added.change.id).unwrap();
    assert!(read_note(&mut core, &id).addenda.is_empty());
    let kept = core.add_addendum(&me(), &id, "dois").unwrap().value;
    let removed = core.remove_addendum(&me(), &kept.id).unwrap();
    assert!(removed.value.archived_at.is_some());
    assert!(read_note(&mut core, &id).addenda.is_empty());
    // An archived addendum still answers its address.
    match core.read(&me(), &kept.address).unwrap() {
        Item::Addendum(found) => assert!(found.archived_at.is_some()),
        other => panic!("expected an addendum, got {other:?}"),
    }
    core.undo(&me(), &removed.change.id).unwrap();
    assert_eq!(texts(&read_note(&mut core, &id)), ["dois"]);
    assert!(matches!(
        core.remove_addendum(&me(), &added.value.id),
        Err(CoreError::NotFound(_))
    ));
}

#[test]
fn an_agent_adds_with_the_boards_token_even_while_another_holds_the_note() {
    let (mut core, _) = core();
    let wall = board(&mut core, Layout::Whiteboard);
    let id = note(&mut core, &wall, "Nota");
    assert!(matches!(
        core.add_addendum(&claude(), &id, "sem token"),
        Err(CoreError::Invalid(_))
    ));
    let gemini = gemini();
    let token = core
        .acquire_token(&gemini, &wall, std::slice::from_ref(&id))
        .unwrap();
    let _gemini = gemini.with_token(Some(token.token));
    let claude = holding(&mut core, &claude(), &wall);
    let added = core.add_addendum(&claude, &id, "branch feat/x").unwrap();
    assert_eq!(
        added.value.author,
        Author::Agent {
            name: "Claude Code".into()
        }
    );
    // The addendum does not make Claude's token hold the note.
    let other = core
        .acquire_token(&claude, &wall, &[])
        .map(|token| token.notes)
        .unwrap_or_default();
    assert!(!other.contains(&Address::note(&id)));
}

#[test]
fn an_agent_removes_only_the_addenda_it_added() {
    let (mut core, _) = core();
    let wall = board(&mut core, Layout::Whiteboard);
    let id = note(&mut core, &wall, "Nota");
    let mine = core.add_addendum(&me(), &id, "da pessoa").unwrap().value;
    let gemini = holding(&mut core, &gemini(), &wall);
    let theirs = core.add_addendum(&gemini, &id, "do Gemini").unwrap().value;
    let claude = holding(&mut core, &claude(), &wall);
    let own = core.add_addendum(&claude, &id, "do Claude").unwrap().value;
    for (other, says) in [(&mine, "da pessoa"), (&theirs, "de Gemini")] {
        match core.remove_addendum(&claude, &other.id) {
            Err(error @ CoreError::NotAuthor(_)) => {
                assert_eq!(error.body().code, ErrorCode::NotAuthor);
                assert!(error.to_string().starts_with("not_author:"), "{error}");
                assert!(error.to_string().contains(says), "{error}");
            }
            other => panic!("expected not_author, got {other:?}"),
        }
    }
    core.remove_addendum(&claude, &own.id).unwrap();
    core.remove_addendum(&me(), &theirs.id).unwrap();
    assert_eq!(texts(&read_note(&mut core, &id)), ["da pessoa"]);
}

#[test]
fn archive_refuses_an_addendum() {
    let (mut core, _) = core();
    let wall = board(&mut core, Layout::Whiteboard);
    let id = note(&mut core, &wall, "Nota");
    let added = core.add_addendum(&me(), &id, "x").unwrap().value;
    match core.archive(&me(), &added.address) {
        Err(CoreError::Invalid(why)) => assert!(why.contains("note_remove_addendum"), "{why}"),
        other => panic!("expected a refusal, got {other:?}"),
    }
}

#[test]
fn a_sent_note_takes_its_addenda_and_one_undo_brings_all_back() {
    let (mut core, _) = core();
    let wall = board(&mut core, Layout::Whiteboard);
    let tasks = board(&mut core, Layout::Taskboard);
    let id = note(&mut core, &wall, "Nota");
    core.add_addendum(&me(), &id, "um").unwrap();
    core.add_addendum(&me(), &id, "dois").unwrap();
    let sent = core.send_note(&me(), &id, &tasks).unwrap();
    let card = &core.open_board(&me(), &tasks).unwrap().notes[0];
    assert_eq!(texts(card), ["um", "dois"]);
    assert!(card.addenda.iter().all(|a: &Addendum| a.board_id == tasks));
    core.undo(&me(), &sent.change.id).unwrap();
    let back = &core.open_board(&me(), &wall).unwrap().notes[0];
    assert_eq!(texts(back), ["um", "dois"]);
    assert!(back.addenda.iter().all(|a| a.board_id == wall));
}

#[test]
fn archiving_a_note_hides_its_addenda_until_it_comes_back() {
    let (mut core, events) = core();
    let wall = board(&mut core, Layout::Whiteboard);
    let id = note(&mut core, &wall, "Nota");
    core.add_addendum(&me(), &id, "um").unwrap();
    events.take();
    let archived = core.archive(&me(), &Address::note(&id)).unwrap();
    assert!(events.take().pop().unwrap().addenda.is_empty());
    assert!(core.open_board(&me(), &wall).unwrap().notes.is_empty());
    core.undo(&me(), &archived.change.id).unwrap();
    assert_eq!(
        texts(&core.open_board(&me(), &wall).unwrap().notes[0]),
        ["um"]
    );
}

#[test]
fn search_leaves_addenda_out_and_export_keeps_them() {
    let (mut core, _) = core();
    let wall = board(&mut core, Layout::Whiteboard);
    let id = note(&mut core, &wall, "Nota");
    core.add_addendum(&me(), &id, "zebrafino").unwrap();
    assert!(
        core.search(&me(), "zebrafino", None)
            .unwrap()
            .notes
            .is_empty()
    );
    let export = core.export(&me()).unwrap();
    assert_eq!(export.version, 3);
    assert_eq!(texts(&export.boards[0].notes[0]), ["zebrafino"]);
    assert_eq!(
        texts(&core.previews(&me()).unwrap()[0].notes[0]),
        ["zebrafino"]
    );
}
