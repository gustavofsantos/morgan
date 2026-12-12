mod support;

use morgan_protocol::{Command, Layout, NoteInit, NotePatch};
use support::{claude, core, holding, me};

fn note(text: &str) -> NoteInit {
    NoteInit {
        text: text.into(),
        ..Default::default()
    }
}

#[test]
fn recents_are_the_notes_the_person_wrote_last() {
    let (mut core, _) = core();
    let board = core
        .create_board(&me(), "Ideias", Layout::Whiteboard)
        .unwrap()
        .value
        .id;
    let texts = ["Um", "Dois", "Três", "Quatro", "Cinco"];
    let made: Vec<String> = texts
        .iter()
        .map(|text| {
            core.create_note(&me(), &board, note(text))
                .unwrap()
                .value
                .id
        })
        .collect();
    let patch = NotePatch {
        text: Some("Um de novo".into()),
        ..Default::default()
    };
    core.update_note(&me(), &made[0], patch).unwrap();
    core.archive(&me(), &format!("morgan://note/{}", made[3]))
        .unwrap();
    // What an agent writes is not something the person touched.
    let claude = holding(&mut core, &claude(), &board);
    core.create_note(&claude, &board, note("Do agente"))
        .unwrap();

    let recents = core.recents(&me()).unwrap();
    let found: Vec<&str> = recents
        .iter()
        .map(|recent| recent.note.text.as_str())
        .collect();
    assert_eq!(found, ["Um de novo", "Cinco", "Três", "Dois"]);
    assert_eq!(recents[0].board_title, "Ideias");

    core.archive(&me(), &format!("morgan://board/{board}"))
        .unwrap();
    let value = core.execute(&me(), Command::Recents).unwrap();
    assert!(value.as_array().unwrap().is_empty());
}
