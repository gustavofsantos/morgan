mod support;

use morgan_protocol::{Command, EXPORT_VERSION, Layout, NoteInit};
use support::{claude, core, gemini, holding, me};

fn note(text: &str) -> NoteInit {
    NoteInit {
        text: text.into(),
        ..Default::default()
    }
}

#[test]
fn settings_name_the_file_and_the_agents_that_wrote() {
    let (core, _) = core();
    let mut core = core.with_location("/tmp/morgan/morgan.db");
    let board = core
        .create_board(&me(), "Ideias", Layout::Whiteboard)
        .unwrap()
        .value
        .id;
    let claude = holding(&mut core, &claude(), &board);
    core.create_note(&claude, &board, note("Um")).unwrap();
    core.create_note(&claude, &board, note("Dois")).unwrap();
    core.release_token(&claude, claude.token.as_deref().unwrap());
    let gemini = holding(&mut core, &gemini(), &board);
    core.create_note(&gemini, &board, note("Três")).unwrap();

    let settings = core.settings(&me()).unwrap();
    assert_eq!(settings.database.as_deref(), Some("/tmp/morgan/morgan.db"));
    let agents: Vec<(&str, u32)> = settings
        .agents
        .iter()
        .map(|agent| (agent.name.as_str(), agent.changes))
        .collect();
    assert_eq!(agents.len(), 2);
    assert!(agents.contains(&("Claude Code", 2)));
    assert!(agents.contains(&("Gemini", 1)));
}

#[test]
fn a_store_without_a_file_and_without_agents() {
    let (mut core, _) = core();
    let settings = core.settings(&me()).unwrap();
    assert_eq!(settings.database, None);
    assert!(settings.agents.is_empty());
}

#[test]
fn export_holds_every_live_board_with_its_notes_and_lines() {
    let (mut core, _) = core();
    let ideas = core
        .create_board(&me(), "Ideias", Layout::Whiteboard)
        .unwrap()
        .value
        .id;
    let one = core.create_note(&me(), &ideas, note("Um")).unwrap().value;
    let two = core.create_note(&me(), &ideas, note("Dois")).unwrap().value;
    core.create_line(&me(), &ideas, &one.id, &two.id).unwrap();
    let old = core
        .create_board(&me(), "Velho", Layout::Taskboard)
        .unwrap()
        .value
        .id;
    core.archive(&me(), &format!("morgan://board/{old}"))
        .unwrap();

    let value = core.execute(&me(), Command::Export).unwrap();
    assert_eq!(value["format"], "morgan");
    assert_eq!(value["version"], EXPORT_VERSION);
    let export = core.export(&me()).unwrap();
    assert_eq!(export.boards.len(), 1);
    assert_eq!(export.boards[0].board.title, "Ideias");
    assert_eq!(export.boards[0].notes.len(), 2);
    assert_eq!(export.boards[0].lines.len(), 1);
    assert!(core.execute(&me(), Command::Settings).is_ok());
    let previews = core.execute(&me(), Command::Previews).unwrap();
    assert_eq!(previews.as_array().unwrap().len(), 1);
    assert_eq!(previews[0]["notes"].as_array().unwrap().len(), 2);
}
