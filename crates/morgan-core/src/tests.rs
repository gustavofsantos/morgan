use super::*;

#[test]
fn opens_new_store_in_wal_mode_at_latest_schema() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(&dir.path().join("s.sqlite3")).unwrap();
    let status = store.status().unwrap();
    assert_eq!(status.journal_mode, "wal");
    assert_eq!(status.schema_version, MIGRATIONS.len() as i64);
}

#[test]
fn reopening_keeps_schema_and_data() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("s.sqlite3");
    Store::open(&path)
        .unwrap()
        .conn
        .execute("INSERT INTO meta (key, value) VALUES ('k', 'v')", [])
        .unwrap();
    let store = Store::open(&path).unwrap();
    let value: String = store
        .conn
        .query_row("SELECT value FROM meta WHERE key = 'k'", [], |r| r.get(0))
        .unwrap();
    assert_eq!(value, "v");
}

#[test]
fn refuses_store_from_newer_build() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("s.sqlite3");
    Connection::open(&path)
        .unwrap()
        .pragma_update(None, "user_version", 999)
        .unwrap();
    assert!(matches!(
        Store::open(&path),
        Err(Error::SchemaTooNew { found: 999, .. })
    ));
}
