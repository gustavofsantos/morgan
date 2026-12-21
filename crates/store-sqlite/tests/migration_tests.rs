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
    assert_eq!(version, 6);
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

/// A card written by schema 3: no createdAt or columnAt in its record, only in its ops.
const CARD_3: &str = r#"
INSERT INTO changes VALUES ('w', 'c1', '{"kind":"person"}', NULL, 1000, NULL, NULL);
INSERT INTO ops (workspace, change_id, kind, item_id, board_id, field, prev, value, at) VALUES
  ('w', 'c1', 'note', 'n1', 'b1', '', 'null', '{}', 1000),
  ('w', 'c1', 'note', 'n1', 'b1', 'column', '"maybe"', '"doing"', 5000),
  ('w', 'c1', 'note', 'n2', 'b2', '', 'null', '{}', 2000);
INSERT INTO records (workspace, kind, id, board_id, data, created) VALUES
  ('w', 'note', 'n1', 'b1', '{"id":"n1","column":"doing"}', 1),
  ('w', 'note', 'n2', 'b2', '{"id":"n2","column":null}', 3);
PRAGMA user_version = 3;"#;

#[test]
fn schema_4_dates_the_cards_of_older_databases() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("morgan.db");
    let connection = rusqlite::Connection::open(&path).unwrap();
    connection
        .execute_batch(include_str!("../src/schema.sql"))
        .unwrap();
    connection.execute_batch(CARD_3).unwrap();
    drop(connection);

    SqliteStore::open(&path).unwrap();
    let connection = rusqlite::Connection::open(&path).unwrap();
    let dates = |id: &str| -> (Option<i64>, Option<i64>) {
        connection
            .query_row(
                "SELECT json_extract(data, '$.createdAt'), json_extract(data, '$.columnAt')
                 FROM records WHERE id = ?1",
                [id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap()
    };
    assert_eq!(dates("n1"), (Some(1000), Some(5000)));
    assert_eq!(
        dates("n2"),
        (Some(2000), None),
        "a whiteboard note has no column"
    );
}

/// A taskboard of schema 4: cards were notes in columns, with an addendum; and a whiteboard note.
const CARDS_4: &str = r##"
INSERT INTO records (workspace, kind, id, board_id, data, created) VALUES
  ('main', 'board', 'b1', 'b1', '{"id":"b1","address":"morgan://board/b1","title":"Summer sale","layout":"taskboard","columns":[{"id":"maybe","name":"Maybe"},{"id":"done","name":"Shipped"},{"id":"doing","name":"Doing","color":"blue"}],"createdAt":1,"openedAt":null,"archivedAt":null}', 1),
  ('main', 'board', 'b2', 'b2', '{"id":"b2","address":"morgan://board/b2","title":"Ideias","layout":"whiteboard","columns":[],"createdAt":1,"openedAt":null,"archivedAt":null}', 1),
  ('main', 'note', 'n1', 'b1', '{"id":"n1","address":"morgan://note/n1","boardId":"b1","text":"# Newsletter\nAugust issue","color":"yellow","author":{"kind":"person"},"x":0,"y":0,"w":260,"h":64,"z":1,"column":"maybe","order":"a1","originBoardId":null,"priority":"important","createdAt":100,"columnAt":100,"archivedAt":null}', 2),
  ('main', 'note', 'n2', 'b1', '{"id":"n2","address":"morgan://note/n2","boardId":"b1","text":"Price list","color":"blue","author":{"kind":"agent","name":"Claude Code"},"x":0,"y":0,"w":260,"h":64,"z":2,"column":"done","order":"a0","originBoardId":"b2","priority":"low","createdAt":200,"columnAt":5000,"archivedAt":null}', 3),
  ('main', 'note', 'w1', 'b2', '{"id":"w1","address":"morgan://note/w1","boardId":"b2","text":"Loose","color":"yellow","author":{"kind":"person"},"x":0,"y":0,"w":260,"h":64,"z":1,"column":null,"order":null,"originBoardId":null,"priority":"normal","createdAt":300,"columnAt":null,"archivedAt":null}', 4),
  ('main', 'addendum', 'a1', 'b1', '{"id":"a1","address":"morgan://addendum/a1","noteId":"n1","boardId":"b1","text":"PR #12","author":{"kind":"person"},"createdAt":150,"archivedAt":null}', 5);
PRAGMA user_version = 4;"##;

#[test]
fn schema_5_turns_cards_into_tasks_and_columns_into_statuses() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("morgan.db");
    let connection = rusqlite::Connection::open(&path).unwrap();
    connection
        .execute_batch(include_str!("../src/schema.sql"))
        .unwrap();
    connection.execute_batch(CARDS_4).unwrap();
    drop(connection);

    let store = SqliteStore::open(&path).unwrap();
    let mut core = Core::new(Box::new(store), Box::new(NoEvents));
    let content = core.open_board(&Ctx::person(), "b1").unwrap();
    let statuses: Vec<(&str, &str)> = content
        .board
        .statuses
        .iter()
        .map(|s| (s.id.as_str(), s.name.as_str()))
        .collect();
    assert_eq!(
        statuses,
        [
            ("maybe", "Backlog"),
            ("todo", "Todo"),
            ("doing", "Doing"),
            ("done", "Shipped"),
            ("canceled", "Canceled")
        ]
    );
    assert!(content.notes.is_empty(), "cards left the notes");
    let tasks: Vec<_> = content
        .tasks
        .iter()
        .map(|t| {
            (
                t.key.as_str(),
                t.title.as_str(),
                t.status.as_str(),
                t.priority,
            )
        })
        .collect();
    use morgan_protocol::Priority;
    assert_eq!(
        tasks,
        [
            ("SUM-1", "Newsletter", "maybe", Priority::High),
            ("SUM-2", "Price list", "done", Priority::Low)
        ]
    );
    assert_eq!(
        content.tasks[0].description,
        "August issue\n\nAddenda:\n- PR #12"
    );
    assert_eq!(content.tasks[1].closed_at, Some(5000));
    assert_eq!(content.tasks[1].status_at, 5000);
    assert_eq!(
        content.tasks[1].author,
        morgan_protocol::Author::Agent {
            name: "Claude Code".into()
        }
    );
    let wall = core.open_board(&Ctx::person(), "b2").unwrap();
    assert_eq!(wall.notes.len(), 1);
    assert!(wall.board.statuses.is_empty());
    leftovers_are_gone(&path);
}

/// What schema 5 leaves behind: no card fields on notes, and the cards' addenda archived.
fn leftovers_are_gone(path: &std::path::Path) {
    let connection = rusqlite::Connection::open(path).unwrap();
    let leftovers: i64 = connection
        .query_row(
            "SELECT count(*) FROM records WHERE kind = 'note' AND json_extract(data, '$.priority') IS NOT NULL",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(leftovers, 0, "notes lose the card fields");
    let archived: Option<i64> = connection
        .query_row(
            "SELECT json_extract(data, '$.archivedAt') FROM records WHERE id = 'a1'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert!(
        archived.is_some(),
        "a card's addenda went into its description"
    );
}

/// Two agents of schema 5: one with the default command, one set by hand to a path.
const AGENTS_5: &str = r##"
INSERT INTO records (workspace, kind, id, board_id, data, created) VALUES
  ('main', 'agent', 'a1', 'a1', '{"id":"a1","address":"morgan://agent/a1","name":"Triage agent","mailbox":"sup-triage","repositories":[],"model":null,"instructions":"","template":"","command":"claude","session":null,"createdAt":1,"archivedAt":null}', 1),
  ('main', 'agent', 'a2', 'a2', '{"id":"a2","address":"morgan://agent/a2","name":"Worker","mailbox":"sup-worker","repositories":[],"model":null,"instructions":"","template":"","command":"agent -p \"$MORGAN_PROMPT\"","session":null,"createdAt":1,"archivedAt":null}', 2);
PRAGMA user_version = 5;"##;

#[test]
fn schema_6_turns_old_commands_into_templates_that_run_as_before() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("morgan.db");
    let connection = rusqlite::Connection::open(&path).unwrap();
    connection
        .execute_batch(include_str!("../src/schema.sql"))
        .unwrap();
    connection.execute_batch(AGENTS_5).unwrap();
    drop(connection);

    SqliteStore::open(&path).unwrap();
    let connection = rusqlite::Connection::open(&path).unwrap();
    let command = |id: &str| -> String {
        connection
            .query_row(
                "SELECT json_extract(data, '$.command') FROM records WHERE id = ?1",
                [id],
                |row| row.get(0),
            )
            .unwrap()
    };
    assert_eq!(
        command("a1"),
        "claude -p \"$MORGAN_PROMPT\" --output-format json {% if model %}--model \"$MORGAN_MODEL\"{% endif %} \
         {% if session %}--resume \"$MORGAN_SESSION\"{% else %}--append-system-prompt \"$MORGAN_INSTRUCTIONS\"{% endif %} \
         {% for n in more_repos %}--add-dir \"$MORGAN_REPO_{{ n }}\" {% endfor %}"
    );
    assert_eq!(
        command("a2"),
        "agent -p \"$MORGAN_PROMPT\"",
        "a template stays as it is"
    );
}
