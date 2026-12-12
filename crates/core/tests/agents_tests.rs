mod support;

use morgan_core::CoreError;
use morgan_protocol::{Command, Layout, NoteInit, NotePatch, SearchResults};
use support::{claude, core, holding, me};

fn note(core: &mut morgan_core::Core, ctx: &morgan_core::Ctx, board: &str, text: &str) -> String {
    core.create_note(
        ctx,
        board,
        NoteInit {
            text: text.into(),
            ..Default::default()
        },
    )
    .unwrap()
    .value
    .id
}

#[test]
fn events_name_the_notes_a_change_wrote() {
    let (mut core, events) = core();
    let board = core
        .create_board(&me(), "Loja", Layout::Whiteboard)
        .unwrap()
        .value
        .id;
    let claude = holding(&mut core, &claude(), &board);
    let id = note(&mut core, &claude, &board, "Frete");
    let events = events.take();
    assert!(events[0].notes.is_empty());
    assert_eq!(events[1].notes, [id]);
    assert_eq!(events[1].change.connection.as_deref(), Some("conn-1"));
}

#[test]
fn several_changes_are_reverted_as_one() {
    let (mut core, events) = core();
    let board = core
        .create_board(&me(), "Loja", Layout::Whiteboard)
        .unwrap()
        .value
        .id;
    let kept = note(&mut core, &me(), &board, "Minha");
    let claude = holding(&mut core, &claude(), &board);
    let created = core
        .create_note(&claude, &board, NoteInit::default())
        .unwrap();
    let edited = core
        .update_note(
            &claude,
            &kept,
            NotePatch {
                text: Some("Minha, revisada pelo agente".into()),
                ..Default::default()
            },
        )
        .unwrap();
    events.take();
    let changes = vec![created.change.id.clone(), edited.change.id.clone()];
    let revert = core.revert(&me(), &changes).unwrap();
    assert_eq!(revert.value.boards, std::slice::from_ref(&board));
    assert_eq!(
        revert.change.reverts.as_deref(),
        Some(edited.change.id.as_str())
    );
    assert_eq!(events.take().len(), 1);
    let content = core.open_board(&me(), &board).unwrap();
    assert_eq!(content.notes.len(), 1);
    assert_eq!(content.notes[0].text, "Minha");
    assert!(matches!(
        core.revert(&me(), &[]),
        Err(CoreError::Invalid(_))
    ));
    let missing = core.revert(&me(), &["nope".into()]);
    assert!(matches!(missing, Err(CoreError::NotFound(_))));
}

#[test]
fn search_finds_every_word_without_case_or_accents() {
    let (mut core, _) = core();
    let loja = core
        .create_board(&me(), "Loja Ação", Layout::Whiteboard)
        .unwrap()
        .value
        .id;
    let outro = core
        .create_board(&me(), "Outro", Layout::Whiteboard)
        .unwrap()
        .value
        .id;
    note(&mut core, &me(), &loja, "Política de devoluções");
    note(&mut core, &me(), &outro, "POLITICA de frete");
    let gone = note(&mut core, &me(), &outro, "Política antiga");
    core.archive(&me(), &morgan_protocol::Address::note(&gone))
        .unwrap();

    let found = core.search(&me(), "politica", Some(&loja)).unwrap();
    let texts: Vec<&str> = found
        .notes
        .iter()
        .map(|hit| hit.note.text.as_str())
        .collect();
    assert_eq!(texts, ["Política de devoluções", "POLITICA de frete"]);
    assert_eq!(found.notes[0].board_title, "Loja Ação");
    let here = core.search(&me(), "politica", Some(&outro)).unwrap();
    assert_eq!(here.notes[0].note.text, "POLITICA de frete");

    let both = core.search(&me(), "frete política", None).unwrap();
    assert_eq!(both.notes.len(), 1);
    let boards = core.search(&me(), "acao", None).unwrap();
    assert_eq!(boards.boards.len(), 1);
    assert_eq!(
        core.search(&me(), "   ", None).unwrap(),
        SearchResults::default()
    );

    let value = core
        .execute(
            &me(),
            Command::Search {
                query: "loja".into(),
                board: None,
            },
        )
        .unwrap();
    assert_eq!(value["boards"][0]["title"], "Loja Ação");
    let reverted = core.execute(&me(), Command::Revert { changes: vec![] });
    assert!(reverted.is_err());
}
