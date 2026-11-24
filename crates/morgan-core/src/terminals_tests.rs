//! Terminal rows (#182): created not started, the next one's default folder, copied with a board,
//! archived and restored with their node, listed in Removed by title, and never indexed.

use serde_json::{Map, Value, json};

use crate::board::new_id;
use crate::board_log::OpInput;
use crate::terminals::{NewTerminal, TerminalState, folder_title};
use crate::{Error, Store};

const STOREFRONT: &str = "/home/jun/code/storefront";

fn store() -> (tempfile::TempDir, Store) {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(&dir.path().join("morgan.sqlite3")).unwrap();
    (dir, store)
}

fn new_terminal(folder: &str) -> NewTerminal {
    NewTerminal {
        folder: folder.into(),
        shell: "/bin/zsh".into(),
        cols: 80,
        rows: 24,
    }
}

fn fields(value: Value) -> Map<String, Value> {
    value.as_object().unwrap().clone()
}

fn write(store: &mut Store, board: &str, record_id: &str, set: Value) {
    let op = OpInput {
        record_id: record_id.into(),
        record_type: "node".into(),
        set: fields(set),
    };
    store.write_board_ops(board, &new_id(), &[op]).unwrap();
}

/// Jun's terminal in `~/code/storefront` on the Checkout redesign board.
fn placed(store: &mut Store) -> (String, String, String) {
    let board = store.create_op_board("Checkout redesign").unwrap();
    let terminal = store.create_terminal(&new_terminal(STOREFRONT)).unwrap();
    let node = new_id();
    write(
        store,
        &board,
        &node,
        json!({"type": "node", "kind": "terminal", "content_id": terminal.id, "x": 0, "y": 0, "w": 656, "h": 424}),
    );
    (board, terminal.id, node)
}

#[test]
fn a_new_terminal_is_not_started_and_named_after_its_folder() {
    let (_dir, mut store) = store();
    let created = store.create_terminal(&new_terminal(STOREFRONT)).unwrap();
    assert_eq!(created.state, TerminalState::New);
    assert_eq!(created.title, "storefront");
    assert_eq!((created.cols, created.rows), (80, 24));
    assert_eq!(created.shell, "/bin/zsh");
    assert_eq!(
        (created.exit_code, &created.last_screen, created.ended_at),
        (None, &None, None)
    );
    assert!(created.created_at > 0);
    assert_eq!(store.terminal(&created.id).unwrap(), created);
    assert!(matches!(
        store.terminal("missing"),
        Err(Error::TerminalMissing)
    ));
    assert_eq!(TerminalState::StoppedByQuit.as_str(), "stopped_by_quit");
}

#[test]
fn the_next_terminal_defaults_to_the_last_folder() {
    let (_dir, mut store) = store();
    assert_eq!(store.last_terminal_folder().unwrap(), None);
    store.create_terminal(&new_terminal(STOREFRONT)).unwrap();
    assert_eq!(
        store.last_terminal_folder().unwrap().as_deref(),
        Some(STOREFRONT)
    );
    store
        .create_terminal(&new_terminal("/home/jun/code/lumen-api"))
        .unwrap();
    assert_eq!(
        store.last_terminal_folder().unwrap().as_deref(),
        Some("/home/jun/code/lumen-api")
    );
}

#[test]
fn a_terminal_needs_a_folder_a_shell_and_a_grid() {
    let (_dir, mut store) = store();
    let mut bad = new_terminal(" ");
    assert!(matches!(
        store.create_terminal(&bad),
        Err(Error::InvalidTerminal(_))
    ));
    bad = new_terminal(STOREFRONT);
    bad.shell = String::new();
    assert!(store.create_terminal(&bad).is_err());
    bad = new_terminal(STOREFRONT);
    bad.cols = 0;
    assert!(store.create_terminal(&bad).is_err());
}

#[test]
fn the_title_is_the_folder_name() {
    assert_eq!(folder_title("/home/jun/code/storefront/"), "storefront");
    assert_eq!(folder_title("/"), "/");
    assert_eq!(folder_title("storefront"), "storefront");
}

#[test]
fn removing_the_node_archives_the_row_and_restoring_brings_it_back() {
    let (_dir, mut store) = store();
    let (board, terminal, node) = placed(&mut store);
    write(
        &mut store,
        &board,
        &node,
        json!({"archived_at": 1_700_000_000_000_i64}),
    );
    assert_eq!(
        store.terminal(&terminal).unwrap().archived_at,
        Some(1_700_000_000_000)
    );
    let removed = store.removed_items(&board).unwrap();
    assert_eq!(removed.len(), 1);
    assert_eq!(removed[0].kind, "terminal");
    assert_eq!(removed[0].title, "storefront");

    store.restore_node(&board, &node).unwrap();
    assert_eq!(store.terminal(&terminal).unwrap().archived_at, None);
    assert!(store.removed_items(&board).unwrap().is_empty());

    // An op that does not touch `archived_at` leaves the row alone.
    write(&mut store, &board, &node, json!({"x": 40}));
    assert_eq!(store.terminal(&terminal).unwrap().archived_at, None);
}

#[test]
fn a_board_copy_gets_a_new_terminal_in_the_same_folder() {
    let (_dir, mut store) = store();
    let (board, terminal, _) = placed(&mut store);
    let copy = store.duplicate_board(&board).unwrap();
    let copied: Vec<String> = store
        .read_items(&copy.id, &crate::board_log::region::Area::All)
        .unwrap()
        .into_iter()
        .filter(|(_, record)| record["kind"] == "terminal")
        .map(|(_, record)| record["content_id"].as_str().unwrap().to_owned())
        .collect();
    assert_eq!(copied.len(), 1);
    assert_ne!(copied[0], terminal);
    let fresh = store.terminal(&copied[0]).unwrap();
    assert_eq!(fresh.folder, STOREFRONT);
    assert_eq!(fresh.state, TerminalState::New);
}

#[test]
fn a_terminal_gets_no_content_doc_and_no_library_row() {
    let (_dir, mut store) = store();
    let (board, terminal, _) = placed(&mut store);
    let opened = store.open_board_records(&board, None).unwrap();
    assert!(opened.contents.is_empty(), "a terminal has no content doc");
    let library = store.library().unwrap();
    assert!(library.iter().all(|item| item.content_id != terminal));
}

#[test]
fn a_terminal_runs_ends_and_keeps_its_last_screen() {
    let (_dir, mut store) = store();
    let row = store.create_terminal(&new_terminal(STOREFRONT)).unwrap();
    let running = store.start_terminal(&row.id, 100, 30).unwrap();
    assert_eq!(running.state, TerminalState::Running);
    assert_eq!((running.cols, running.rows), (100, 30));
    store
        .end_terminal(&row.id, TerminalState::Exited, Some(3), "\x1b[Hbye")
        .unwrap();
    let ended = store.terminal(&row.id).unwrap();
    assert_eq!(ended.state, TerminalState::Exited);
    assert_eq!(ended.exit_code, Some(3));
    assert_eq!(ended.last_screen.as_deref(), Some("\x1b[Hbye"));
    assert!(ended.ended_at.is_some());
    // A restart clears the ending and replaces the old screen.
    let again = store.start_terminal(&row.id, 80, 24).unwrap();
    assert_eq!(
        (
            again.state,
            again.exit_code,
            again.ended_at,
            again.last_screen
        ),
        (TerminalState::Running, None, None, None)
    );
    assert!(matches!(
        store.start_terminal("missing", 80, 24),
        Err(Error::TerminalMissing)
    ));
    assert!(store.start_terminal(&row.id, 0, 24).is_err());
}

#[test]
fn a_title_is_set_and_running_terminals_are_stopped_at_startup() {
    let (_dir, mut store) = store();
    let row = store.create_terminal(&new_terminal(STOREFRONT)).unwrap();
    store.set_terminal_title(&row.id, "claude").unwrap();
    assert_eq!(store.terminal(&row.id).unwrap().title, "claude");
    store.start_terminal(&row.id, 80, 24).unwrap();
    assert_eq!(store.mark_running_terminals_stopped().unwrap(), 1);
    assert_eq!(
        store.terminal(&row.id).unwrap().state,
        TerminalState::StoppedByQuit
    );
    assert_eq!(store.mark_running_terminals_stopped().unwrap(), 0);
}

#[test]
fn a_running_terminal_saves_its_screen_and_an_ended_one_keeps_its_last() {
    let (_dir, mut store) = store();
    let row = store.create_terminal(&new_terminal(STOREFRONT)).unwrap();
    assert!(!store.save_terminal_screen(&row.id, "not started").unwrap());
    store.start_terminal(&row.id, 80, 24).unwrap();
    assert!(store.save_terminal_screen(&row.id, "$ pnpm test").unwrap());
    assert_eq!(
        store.terminal(&row.id).unwrap().last_screen.as_deref(),
        Some("$ pnpm test")
    );
    // A crash: the next start marks it stopped and the saved screen stays.
    store.mark_running_terminals_stopped().unwrap();
    assert!(!store.save_terminal_screen(&row.id, "too late").unwrap());
    let stopped = store.terminal(&row.id).unwrap();
    assert_eq!(stopped.state, TerminalState::StoppedByQuit);
    assert_eq!(stopped.last_screen.as_deref(), Some("$ pnpm test"));
    assert!(!store.save_terminal_screen("missing", "x").unwrap());
}
