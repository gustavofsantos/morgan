use morgan_core::{Error, Store, sessions::SessionState};
use serde_json::json;

#[test]
fn sessions_survive_restart_and_index_rebuild_with_ordered_append_only_items() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("morgan.sqlite3");
    let mut store = Store::open(&path).unwrap();
    let mut session = store
        .create_session("Private session", json!({"model": "example"}))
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
