use morgan_core::{Core, Ctx, NoEvents};
use morgan_protocol::Layout;
use morgan_store_sqlite::SqliteStore;

/// A database made by schema 1, before changes kept their work.
const SCHEMA_1: &str = "CREATE TABLE changes (workspace TEXT NOT NULL, id TEXT NOT NULL,
    author TEXT NOT NULL, connection TEXT, started_at INTEGER NOT NULL, reverts TEXT,
    PRIMARY KEY (workspace, id));
CREATE TABLE ops (seq INTEGER PRIMARY KEY AUTOINCREMENT, workspace TEXT NOT NULL,
    change_id TEXT NOT NULL, kind TEXT NOT NULL, item_id TEXT NOT NULL, board_id TEXT NOT NULL,
    field TEXT NOT NULL, prev TEXT NOT NULL, value TEXT NOT NULL, at INTEGER NOT NULL);
CREATE TABLE records (workspace TEXT NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL,
    board_id TEXT NOT NULL, data TEXT NOT NULL, created INTEGER NOT NULL,
    PRIMARY KEY (workspace, kind, id));
CREATE TABLE recents (workspace TEXT NOT NULL, board_id TEXT NOT NULL,
    opened_at INTEGER NOT NULL, PRIMARY KEY (workspace, board_id));
CREATE TABLE settings (workspace TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL,
    PRIMARY KEY (workspace, key));
PRAGMA user_version = 1;";

#[test]
fn a_schema_1_database_is_brought_up_to_date() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("morgan.db");
    rusqlite::Connection::open(&path)
        .unwrap()
        .execute_batch(SCHEMA_1)
        .unwrap();

    let store = SqliteStore::open(&path).unwrap();
    let mut core = Core::new(Box::new(store), Box::new(NoEvents));
    let board = core
        .create_board(&Ctx::person(), "Loja", Layout::Whiteboard)
        .unwrap();
    assert_eq!(board.value.title, "Loja");
    let connection = rusqlite::Connection::open(&path).unwrap();
    let version: i64 = connection
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .unwrap();
    assert_eq!(version, 3);
    let diagram_column: i64 = connection
        .query_row(
            "SELECT count(*) FROM pragma_table_xinfo('records') WHERE name = 'diagram_id'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(
        diagram_column, 1,
        "schema 3 indexes members by their diagram"
    );
}
