use morgan_core::{Error, Store, sessions::SessionState};
use serde_json::json;

#[test]
fn sessions_survive_restart_and_index_rebuild_with_ordered_append_only_items() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("morgan.sqlite3");
    let mut store = Store::open(&path).unwrap();
    let mut session = store
        .create_session("Product copy for Maya", json!({"model": "example"}))
        .unwrap();
    assert_eq!(
        uuid::Uuid::parse_str(&session.id)
            .unwrap()
            .get_version_num(),
        7
    );
    store
        .append_session_item(&session.id, 0, "user", &json!({"text": "first"}))
        .unwrap();
    store
        .append_session_item(&session.id, 1, "assistant", &json!({"text": "second"}))
        .unwrap();
    assert!(matches!(
        store.append_session_item(&session.id, 1, "user", &json!({})),
        Err(Error::SessionSequenceConflict {
            expected: 1,
            actual: 2
        })
    ));
    session.state = SessionState::Completed;
    session.archived_at = Some(123);
    store.update_session(&session).unwrap();
    store.rebuild_index().unwrap();
    drop(store);

    let store = Store::open(&path).unwrap();
    assert!(store.session(&session.id).unwrap() == session);
    let items = store.session_items(&session.id).unwrap();
    assert_eq!(
        items.iter().map(|item| item.seq).collect::<Vec<_>>(),
        [0, 1]
    );
    assert_eq!(items[0].payload, json!({"text": "first"}));
    assert_eq!(items[1].payload, json!({"text": "second"}));
    assert!(matches!(
        store.session_items("missing"),
        Err(Error::SessionMissing)
    ));
    drop(store);

    let conn = rusqlite::Connection::open(path).unwrap();
    assert!(
        conn.execute("UPDATE session_items SET payload = '{}'", [])
            .is_err()
    );
    assert!(conn.execute("DELETE FROM session_items", []).is_err());
}

#[test]
fn migration_adds_sessions_to_an_existing_store_without_disturbing_boards() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("old.sqlite");
    let mut store = Store::open(&path).unwrap();
    let board_id = store.open_default_board().unwrap().board.id().to_owned();
    drop(store);
    let connection = rusqlite::Connection::open(&path).unwrap();
    connection
        .execute_batch("DROP TABLE board_snapshots; DROP TABLE board_ops; DROP TABLE dismissed_conflicts; DROP TABLE agent_activity; DROP TABLE turn_heads; DROP TABLE session_items; DROP TABLE sessions; PRAGMA user_version = 4;")
        .unwrap();
    drop(connection);

    let mut migrated = Store::open(&path).unwrap();
    assert_eq!(migrated.open_default_board().unwrap().board.id(), board_id);
    let session = migrated
        .create_session("New session", json!({"model": "example"}))
        .unwrap();
    assert!(migrated.session_items(&session.id).unwrap().is_empty());
}

#[test]
fn running_sessions_become_interrupted_and_only_those() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = Store::open(&dir.path().join("morgan.sqlite3")).unwrap();
    let mut running = store.create_session("Running", json!({})).unwrap();
    running.state = SessionState::Running;
    store.update_session(&running).unwrap();
    let mut done = store.create_session("Done", json!({})).unwrap();
    done.state = SessionState::Completed;
    store.update_session(&done).unwrap();

    assert_eq!(
        store.interrupt_running_sessions().unwrap(),
        [running.id.clone()]
    );
    assert_eq!(
        store.session(&running.id).unwrap().state,
        SessionState::Interrupted
    );
    assert_eq!(
        store.session(&done.id).unwrap().state,
        SessionState::Completed
    );
    assert!(store.interrupt_running_sessions().unwrap().is_empty());
}

#[test]
fn a_paused_session_and_its_usage_survive_a_restart() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("morgan.sqlite3");
    let mut store = Store::open(&path).unwrap();
    let mut session = store.create_session("Restock plan", json!({})).unwrap();
    assert_eq!(store.session_usage(&session.id).unwrap(), None);

    session.state = SessionState::Paused;
    store.update_session(&session).unwrap();
    let usage = json!({"input_tokens": 1200, "output_tokens": 80, "cached_input_tokens": 900});
    store.set_session_usage(&session.id, &usage).unwrap();
    drop(store);

    let store = Store::open(&path).unwrap();
    assert_eq!(
        store.session(&session.id).unwrap().state,
        SessionState::Paused
    );
    assert_eq!(store.session_usage(&session.id).unwrap(), Some(usage));
}

#[test]
fn usage_of_a_missing_session_is_refused() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = Store::open(&dir.path().join("morgan.sqlite3")).unwrap();
    assert!(matches!(
        store.session_usage("missing"),
        Err(Error::SessionMissing)
    ));
    assert!(matches!(
        store.set_session_usage("missing", &json!({})),
        Err(Error::SessionMissing)
    ));
}
