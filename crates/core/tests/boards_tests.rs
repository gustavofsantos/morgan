mod support;

use morgan_core::{CoreError, Ctx};
use morgan_protocol::{Author, Command, Item, Layout};
use support::{claude, core, holding, me};

#[test]
fn a_new_board_is_listed_and_readable_by_address() {
    let (mut core, events) = core();
    let created = core
        .create_board(
            &me(),
            "  Lançamento da liquidação de verão ",
            Layout::Whiteboard,
        )
        .unwrap();
    let board = created.value;
    assert_eq!(board.title, "Lançamento da liquidação de verão");
    assert_eq!(board.address, format!("morgan://board/{}", board.id));
    assert!(board.statuses.is_empty());
    assert!(board.prefix.is_empty());
    assert_eq!(created.change.author, Author::Person);

    let listed = core.list_boards(&me()).unwrap();
    assert_eq!(listed.len(), 1);
    assert_eq!(listed[0].id, board.id);

    let Item::Board(content) = core.read(&me(), &board.address).unwrap() else {
        panic!("not a board");
    };
    assert_eq!(content.board.title, board.title);
    assert!(content.notes.is_empty());

    let events = events.take();
    assert_eq!(events.len(), 1);
    assert_eq!(events[0].boards, vec![board.id.clone()]);
    assert_eq!(events[0].change.id, created.change.id);
}

#[test]
fn boards_are_listed_by_last_use_and_titles_are_cleaned() {
    let mut core = core().0.with_clock(clock);
    let first = core
        .create_board(&me(), "", Layout::Whiteboard)
        .unwrap()
        .value;
    let second = core
        .create_board(&me(), "Redesenho do checkout", Layout::Taskboard)
        .unwrap()
        .value;
    assert_eq!(first.title, "Untitled");
    let names: Vec<&str> = second.statuses.iter().map(|s| s.name.as_str()).collect();
    assert_eq!(
        names,
        ["Backlog", "Todo", "In Progress", "Done", "Canceled"]
    );
    assert_eq!(second.prefix, "RED");

    let ids = |core: &mut morgan_core::Core| -> Vec<String> {
        core.list_boards(&me())
            .unwrap()
            .into_iter()
            .map(|b| b.id)
            .collect()
    };
    assert_eq!(ids(&mut core), vec![second.id.clone(), first.id.clone()]);
    let opened = core.open_board(&me(), &first.id).unwrap();
    assert!(opened.board.opened_at.is_some());
    assert_eq!(ids(&mut core), vec![first.id.clone(), second.id.clone()]);

    let long = "x".repeat(201);
    assert!(matches!(
        core.create_board(&me(), &long, Layout::Whiteboard),
        Err(CoreError::Invalid(_))
    ));
}

#[test]
fn renaming_and_archiving_can_be_undone() {
    let (mut core, events) = core();
    let board = core
        .create_board(&me(), "Fluxo", Layout::Whiteboard)
        .unwrap()
        .value;
    let renamed = core
        .rename_board(&me(), &board.id, "Fluxo de devoluções e trocas")
        .unwrap();
    assert_eq!(renamed.value.title, "Fluxo de devoluções e trocas");

    let archived = core.archive(&me(), &board.address).unwrap();
    assert!(core.list_boards(&me()).unwrap().is_empty());
    let Item::Board(content) = archived.value else {
        panic!()
    };
    assert!(content.board.archived_at.is_some());
    assert!(matches!(
        core.open_board(&me(), &board.id),
        Err(CoreError::NotFound(_))
    ));
    assert!(core.rename_board(&me(), &board.id, "x").is_err());

    let undo = core.undo(&me(), &archived.change.id).unwrap();
    assert_eq!(undo.value.boards, vec![board.id.clone()]);
    assert_eq!(
        undo.change.reverts.as_deref(),
        Some(archived.change.id.as_str())
    );
    let listed = core.list_boards(&me()).unwrap();
    assert_eq!(listed[0].title, "Fluxo de devoluções e trocas");

    core.undo(&me(), &renamed.change.id).unwrap();
    assert_eq!(core.list_boards(&me()).unwrap()[0].title, "Fluxo");
    assert_eq!(events.take().len(), 5);
}

#[test]
fn undoing_a_creation_archives_and_undoing_that_restores() {
    let (mut core, _) = core();
    let created = core
        .create_board(&claude(), "Retrospectiva", Layout::Whiteboard)
        .unwrap();
    assert_eq!(
        created.change.author,
        Author::Agent {
            name: "Claude Code".into()
        }
    );
    assert_eq!(created.change.connection.as_deref(), Some("conn-1"));
    let undo = core.undo(&me(), &created.change.id).unwrap();
    assert!(core.list_boards(&me()).unwrap().is_empty());
    let again = core.undo(&me(), &created.change.id).unwrap();
    assert!(again.value.skipped.len() == 1);
    core.undo(&me(), &undo.change.id).unwrap();
    assert_eq!(core.list_boards(&me()).unwrap().len(), 1);
}

#[test]
fn a_field_written_since_is_kept_and_reported() {
    let (mut core, _) = core();
    let board = core
        .create_board(&me(), "A", Layout::Whiteboard)
        .unwrap()
        .value;
    let claude = holding(&mut core, &claude(), &board.id);
    let first = core.rename_board(&claude, &board.id, "B").unwrap();
    core.rename_board(&me(), &board.id, "C").unwrap();
    let undo = core.undo(&me(), &first.change.id).unwrap();
    assert_eq!(undo.value.skipped, vec![board.address.clone()]);
    assert_eq!(core.list_boards(&me()).unwrap()[0].title, "C");
}

#[test]
fn bad_addresses_and_missing_items() {
    let (mut core, _) = core();
    assert!(matches!(
        core.read(&me(), "nope"),
        Err(CoreError::Invalid(_))
    ));
    for uri in [
        "morgan://board/x",
        "morgan://note/x",
        "morgan://line/x",
        "morgan://change/x",
    ] {
        let error = core.read(&me(), uri).unwrap_err();
        assert!(matches!(error, CoreError::NotFound(_)), "{uri}");
        assert_eq!(error.body().code, morgan_protocol::ErrorCode::NotFound);
    }
    assert!(core.undo(&me(), "x").is_err());
    assert!(core.archive(&me(), "morgan://change/x").is_err());
    assert!(core.archive(&me(), "morgan://board/x").is_err());
    let other = Ctx {
        workspace: "other".into(),
        ..me()
    };
    core.create_board(&me(), "A", Layout::Whiteboard).unwrap();
    assert!(core.list_boards(&other).unwrap().is_empty());
}

#[test]
fn execute_speaks_commands() {
    let (mut core, _) = core();
    let created = core
        .execute(
            &me(),
            Command::CreateBoard {
                title: "Redesenho".into(),
                layout: Layout::Whiteboard,
            },
        )
        .unwrap();
    let id = created["value"]["id"].as_str().unwrap().to_owned();
    let list = core.execute(&me(), Command::ListBoards).unwrap();
    assert_eq!(list[0]["title"], "Redesenho");
    let commands = vec![
        Command::OpenBoard { board: id.clone() },
        Command::RenameBoard {
            board: id.clone(),
            title: "R".into(),
        },
        Command::Read {
            uri: format!("morgan://board/{id}"),
        },
        Command::CreateNote {
            board: id.clone(),
            note: Default::default(),
        },
    ];
    for command in commands {
        core.execute(&me(), command).unwrap();
    }
    let archived = core
        .execute(&me(), Command::ArchiveBoard { board: id.clone() })
        .unwrap();
    let change = archived["change"]["id"].as_str().unwrap().to_owned();
    core.execute(&me(), Command::Undo { change }).unwrap();
    assert_eq!(
        core.execute(&me(), Command::ListBoards)
            .unwrap()
            .as_array()
            .unwrap()
            .len(),
        1
    );
}

fn clock() -> i64 {
    use std::sync::atomic::{AtomicI64, Ordering};
    static NOW: AtomicI64 = AtomicI64::new(1_000);
    NOW.fetch_add(10, Ordering::SeqCst)
}
