use automerge::{AutoCommit, ReadDoc, transaction::Transactable};
use base64::Engine;

use super::*;

fn state() -> (tempfile::TempDir, AppState) {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(&dir.path().join("morgan.sqlite3")).unwrap();
    (dir, app_state(store))
}

fn encode(bytes: Vec<u8>) -> String {
    BASE64.encode(bytes)
}

#[test]
fn health_reports_the_store() {
    let (_dir, state) = state();
    let health = health_of(&state).unwrap();
    assert_eq!(health.journal_mode, "wal");
    assert_eq!(health.version, morgan_core::VERSION);
}

#[test]
fn saving_or_polling_before_a_board_is_open_is_refused() {
    let (_dir, state) = state();
    assert_eq!(save(&state, vec![]).unwrap_err(), "no board is open");
    assert_eq!(
        poll(&state, "x", 0).err().unwrap(),
        "board is no longer open"
    );
}

#[test]
fn a_change_saved_by_the_ui_is_stored_and_a_bad_payload_is_rejected() {
    let (_dir, state) = state();
    let snapshot = open_board(&state).unwrap();
    let bytes = BASE64.decode(&snapshot.board).unwrap();
    let mut ui = AutoCommit::load(&bytes).unwrap();
    let before = ui.get_heads();
    let nodes = ui.get(automerge::ROOT, "nodes").unwrap().unwrap().1;
    let node = ui.map_range(&nodes, ..).next().unwrap().id();
    ui.put(&node, "x", 321.0).unwrap();
    let changes = encode(ui.save_after(&before));

    save(
        &state,
        vec![DocChanges {
            doc_id: snapshot.board_id.clone(),
            changes,
        }],
    )
    .unwrap();

    let invalid = save(
        &state,
        vec![DocChanges {
            doc_id: "d1".to_owned(),
            changes: "***".to_owned(),
        }],
    );
    assert!(invalid.unwrap_err().starts_with("doc d1:"));
}

#[test]
fn polling_returns_the_cursor_and_counts_ticks() {
    let (_dir, state) = state();
    let snapshot = open_board(&state).unwrap();
    // The cursor is read before the first open creates the default board, so the
    // first poll may replay those rows; the next one, from the new cursor, is quiet.
    let first = poll(&state, &snapshot.board_id, snapshot.cursor).unwrap();
    let second = poll(&state, &snapshot.board_id, first.cursor).unwrap();
    assert!(second.docs.is_empty());
    assert_eq!(second.cursor, first.cursor);
    assert_eq!(state.core.lock().unwrap().polls.ticks, 2);
    assert!(poll(&state, "another-board", 0).is_err());
}

#[test]
fn the_poll_summary_resets_after_its_window() {
    let mut polls = PollSummary::new();
    polls.record(true);
    assert_eq!((polls.ticks, polls.applies), (1, 1));
    polls.window_start = std::time::Instant::now() - POLL_SUMMARY_WINDOW;
    polls.record(false);
    assert_eq!((polls.ticks, polls.applies), (0, 0));
}

#[test]
fn a_poisoned_lock_is_reported() {
    let (_dir, state) = state();
    let state = std::sync::Arc::new(state);
    let other = state.clone();
    let _ = std::thread::spawn(move || {
        let _guard = other.core.lock().unwrap();
        panic!("poison");
    })
    .join();
    assert_eq!(health_of(&state).err().unwrap(), "store lock poisoned");
}
