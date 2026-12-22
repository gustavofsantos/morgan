//! The SQLite adapter of the core's [`Store`] port.

use std::path::Path;

use morgan_core::{Op, RecordKind, RecordRef, Store, StoreError, Tx};
use morgan_protocol::{Author, Change, Millis};
use rusqlite::{Connection, OptionalExtension, Row, Transaction, params};
use serde_json::Value;

const SCHEMA: &str = include_str!("schema.sql");
const SCHEMA_VERSION: i64 = 6;
/// What brings a database of each older version to the next.
const MIGRATIONS: [&str; 5] = [
    "ALTER TABLE changes ADD COLUMN work TEXT;",
    "ALTER TABLE records ADD COLUMN diagram_id TEXT GENERATED ALWAYS AS (json_extract(data, '$.diagram')) VIRTUAL;
     CREATE INDEX records_by_diagram ON records (workspace, kind, diagram_id, created);",
    // Kanban cards count their lifetime: every note gets when it was written and, on a kanban,
    // when it came into its column, read from the op log.
    "UPDATE records SET data = json_set(data, '$.createdAt', (SELECT MIN(at) FROM ops
         WHERE ops.workspace = records.workspace AND ops.kind = 'note' AND ops.item_id = records.id))
     WHERE kind = 'note' AND json_extract(data, '$.createdAt') IS NULL;
     UPDATE records SET data = json_set(data, '$.columnAt', COALESCE((SELECT MAX(at) FROM ops
         WHERE ops.workspace = records.workspace AND ops.kind = 'note' AND ops.item_id = records.id
           AND ops.field IN ('column', 'boardId')), json_extract(data, '$.createdAt')))
     WHERE kind = 'note' AND json_extract(data, '$.column') IS NOT NULL
       AND json_extract(data, '$.columnAt') IS NULL;",
    // Taskboards have tasks, not notes: every card becomes a task with the same id (its first line
    // the title, the rest and its live addenda the description), and the columns become statuses
    // with a category (maybe → backlog, done → completed, the others → started), plus a Todo and a
    // Canceled. Cards leave the notes; their addenda are archived; whiteboard notes lose the card fields.
    "CREATE TEMP TABLE cards AS
       SELECT n.workspace AS workspace, n.id AS id, n.board_id AS board_id, n.created AS created,
              n.data AS data, trim(COALESCE(json_extract(n.data, '$.text'), '')) AS t
       FROM records n JOIN records b
         ON b.workspace = n.workspace AND b.kind = 'board' AND b.id = n.board_id
       WHERE n.kind = 'note' AND json_extract(b.data, '$.layout') = 'taskboard';
     CREATE TEMP TABLE card_text AS
       SELECT workspace, id,
              trim(ltrim(CASE WHEN instr(t, char(10)) > 0 THEN substr(t, 1, instr(t, char(10)) - 1)
                              ELSE t END, '# ')) AS title,
              CASE WHEN instr(t, char(10)) > 0 THEN trim(substr(t, instr(t, char(10)) + 1)) ELSE '' END
                AS rest,
              (SELECT group_concat('- ' || json_extract(a.data, '$.text'), char(10)) FROM records a
                WHERE a.workspace = cards.workspace AND a.kind = 'addendum'
                  AND json_extract(a.data, '$.noteId') = cards.id
                  AND json_extract(a.data, '$.archivedAt') IS NULL) AS addenda
       FROM cards;
     INSERT INTO records (workspace, kind, id, board_id, data, created)
       SELECT c.workspace, 'task', c.id, c.board_id, json_object(
           'id', c.id,
           'address', 'morgan://task/' || c.id,
           'boardId', c.board_id,
           'number', ROW_NUMBER() OVER (PARTITION BY c.workspace, c.board_id ORDER BY c.created, c.id),
           'title', CASE WHEN x.title = '' THEN 'Untitled' ELSE x.title END,
           'description', x.rest || CASE WHEN x.addenda IS NULL THEN ''
               ELSE CASE WHEN x.rest = '' THEN '' ELSE char(10) || char(10) END
                    || 'Addenda:' || char(10) || x.addenda END,
           'status', COALESCE(json_extract(c.data, '$.column'), 'maybe'),
           'priority', CASE json_extract(c.data, '$.priority')
               WHEN 'important' THEN 'high' WHEN 'low' THEN 'low' ELSE 'none' END,
           'assignee', NULL,
           'threadId', NULL,
           'order', COALESCE(json_extract(c.data, '$.order'), 'a0'),
           'author', json(COALESCE(json_extract(c.data, '$.author'), '{\"kind\":\"person\"}')),
           'createdAt', COALESCE(json_extract(c.data, '$.createdAt'), c.created),
           'statusAt', COALESCE(json_extract(c.data, '$.columnAt'), json_extract(c.data, '$.createdAt'),
               c.created),
           'closedAt', CASE WHEN json_extract(c.data, '$.column') = 'done'
               THEN COALESCE(json_extract(c.data, '$.columnAt'), c.created) END,
           'archivedAt', json_extract(c.data, '$.archivedAt'),
           'fromNote', NULL), c.created
       FROM cards c JOIN card_text x ON x.workspace = c.workspace AND x.id = c.id;
     UPDATE records SET data = json_set(data, '$.archivedAt',
         CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER))
       WHERE kind = 'addendum' AND json_extract(data, '$.archivedAt') IS NULL
         AND EXISTS (SELECT 1 FROM cards c WHERE c.workspace = records.workspace
                     AND c.id = json_extract(records.data, '$.noteId'));
     DELETE FROM records WHERE kind = 'note'
       AND EXISTS (SELECT 1 FROM cards c WHERE c.workspace = records.workspace AND c.id = records.id);
     UPDATE records SET data = json_remove(data, '$.column', '$.order', '$.originBoardId',
         '$.priority', '$.columnAt')
       WHERE kind = 'note' AND EXISTS (SELECT 1 FROM records b WHERE b.workspace = records.workspace
         AND b.kind = 'board' AND b.id = records.board_id
         AND json_extract(b.data, '$.layout') = 'whiteboard');
     UPDATE records SET data = json_remove(json_set(data, '$.statuses', json((
         SELECT json_group_array(json(s)) FROM (
           SELECT s FROM (
             SELECT json_object('id', json_extract(c.value, '$.id'),
                 'name', CASE WHEN json_extract(c.value, '$.id') = 'maybe'
                              AND json_extract(c.value, '$.name') = 'Maybe' THEN 'Backlog'
                         ELSE json_extract(c.value, '$.name') END,
                 'category', CASE json_extract(c.value, '$.id') WHEN 'maybe' THEN 'backlog'
                             WHEN 'done' THEN 'completed' ELSE 'started' END) AS s,
               CASE json_extract(c.value, '$.id') WHEN 'maybe' THEN 0 WHEN 'done' THEN 3 ELSE 2 END AS r,
               c.key AS k
             FROM json_each(records.data, '$.columns') c
             UNION ALL
             SELECT json_object('id', CASE WHEN EXISTS (SELECT 1 FROM json_each(records.data, '$.columns') o
                     WHERE json_extract(o.value, '$.id') = 'todo') THEN 'todo-1' ELSE 'todo' END,
                 'name', 'Todo', 'category', 'unstarted'), 1, 0
             UNION ALL
             SELECT json_object('id', 'in-progress', 'name', 'In Progress', 'category', 'started'), 2, 0
             WHERE NOT EXISTS (SELECT 1 FROM json_each(records.data, '$.columns') o
                 WHERE json_extract(o.value, '$.id') NOT IN ('maybe', 'done'))
             UNION ALL
             SELECT json_object('id', CASE WHEN EXISTS (SELECT 1 FROM json_each(records.data, '$.columns') o
                     WHERE json_extract(o.value, '$.id') = 'canceled') THEN 'canceled-1' ELSE 'canceled' END,
                 'name', 'Canceled', 'category', 'canceled'), 4, 0)
           ORDER BY r, k)))), '$.columns')
       WHERE kind = 'board' AND json_extract(data, '$.layout') = 'taskboard';
     UPDATE records SET data = json_remove(data, '$.columns')
       WHERE kind = 'board' AND json_extract(data, '$.layout') = 'whiteboard';
     DROP TABLE cards;
     DROP TABLE card_text;",
    // An agent's command becomes a template for the person's login shell, its values in $MORGAN_*
    // variables: a command saved as a program and its first arguments gets the flags Morgan used to
    // add itself, so it runs as before.
    r#"UPDATE records SET data = json_set(data, '$.command', trim(json_extract(data, '$.command'))
         || ' -p "$MORGAN_PROMPT" --output-format json {% if model %}--model "$MORGAN_MODEL"{% endif %} '
         || '{% if session %}--resume "$MORGAN_SESSION"{% else %}--append-system-prompt "$MORGAN_INSTRUCTIONS"{% endif %} '
         || '{% for n in more_repos %}--add-dir "$MORGAN_REPO_{{ n }}" {% endfor %}')
       WHERE kind = 'agent' AND instr(json_extract(data, '$.command'), '$MORGAN_') = 0;"#,
];

pub struct SqliteStore {
    conn: Connection,
}

impl SqliteStore {
    /// Opens (or creates) the file and brings its schema up to date.
    pub fn open(path: &Path) -> Result<Self, StoreError> {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir).map_err(|error| StoreError(error.to_string()))?;
        }
        let conn = Connection::open(path).map_err(err)?;
        conn.pragma_update(None, "journal_mode", "WAL")
            .map_err(err)?;
        conn.pragma_update(None, "synchronous", "NORMAL")
            .map_err(err)?;
        Self::ready(conn)
    }

    /// A store that lives in memory, for tests.
    pub fn in_memory() -> Result<Self, StoreError> {
        Self::ready(Connection::open_in_memory().map_err(err)?)
    }

    fn ready(conn: Connection) -> Result<Self, StoreError> {
        conn.busy_timeout(std::time::Duration::from_secs(5))
            .map_err(err)?;
        let version: i64 = conn
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .map_err(err)?;
        if version > SCHEMA_VERSION {
            return Err(StoreError(format!(
                "the database is version {version}, newer than this Morgan ({SCHEMA_VERSION})"
            )));
        }
        let steps = if version == 0 {
            SCHEMA.to_owned()
        } else {
            MIGRATIONS[version as usize - 1..].concat()
        };
        if version < SCHEMA_VERSION {
            conn.execute_batch(&format!(
                "BEGIN; {steps} PRAGMA user_version = {SCHEMA_VERSION}; COMMIT;"
            ))
            .map_err(err)?;
        }
        Ok(Self { conn })
    }
}

fn err(error: rusqlite::Error) -> StoreError {
    StoreError(error.to_string())
}

fn parse_json(text: String) -> rusqlite::Result<Value> {
    serde_json::from_str(&text).map_err(|error| {
        rusqlite::Error::FromSqlConversionFailure(0, rusqlite::types::Type::Text, Box::new(error))
    })
}

impl Store for SqliteStore {
    fn begin(&mut self) -> Result<Box<dyn Tx + '_>, StoreError> {
        let tx = self
            .conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(err)?;
        Ok(Box::new(SqliteTx { tx }))
    }
}

struct SqliteTx<'a> {
    tx: Transaction<'a>,
}

const OP_COLUMNS: &str = "seq, change_id, kind, item_id, board_id, field, prev, value, at";

fn op_from_row(row: &Row<'_>) -> rusqlite::Result<Op> {
    let kind: String = row.get(2)?;
    Ok(Op {
        seq: row.get(0)?,
        change: row.get(1)?,
        kind: RecordKind::parse(&kind).unwrap_or(RecordKind::Note),
        id: row.get(3)?,
        board: row.get(4)?,
        field: row.get(5)?,
        prev: parse_json(row.get(6)?)?,
        value: parse_json(row.get(7)?)?,
        at: row.get(8)?,
    })
}

fn change_from_row(row: &Row<'_>) -> rusqlite::Result<Change> {
    let id: String = row.get(0)?;
    let author = parse_json(row.get(1)?)?;
    Ok(Change {
        address: morgan_protocol::Address::change(&id),
        id,
        author: serde_json::from_value(author).map_err(|error| {
            rusqlite::Error::FromSqlConversionFailure(
                1,
                rusqlite::types::Type::Text,
                Box::new(error),
            )
        })?,
        connection: row.get(2)?,
        started_at: row.get(3)?,
        reverts: row.get(4)?,
        work: row.get(5)?,
    })
}

impl Tx for SqliteTx<'_> {
    fn record(&self, ws: &str, kind: RecordKind, id: &str) -> Result<Option<Value>, StoreError> {
        self.tx
            .query_row(
                "SELECT data FROM records WHERE workspace = ?1 AND kind = ?2 AND id = ?3",
                params![ws, kind.as_str(), id],
                |row| parse_json(row.get(0)?),
            )
            .optional()
            .map_err(err)
    }

    fn records(
        &self,
        ws: &str,
        kind: RecordKind,
        board: Option<&str>,
    ) -> Result<Vec<Value>, StoreError> {
        let mut statement = self
            .tx
            .prepare_cached(
                "SELECT data FROM records WHERE workspace = ?1 AND kind = ?2
                 AND (?3 IS NULL OR board_id = ?3) ORDER BY created, id",
            )
            .map_err(err)?;
        let rows = statement
            .query_map(params![ws, kind.as_str(), board], |row| {
                parse_json(row.get(0)?)
            })
            .map_err(err)?;
        rows.collect::<Result<_, _>>().map_err(err)
    }

    fn members(&self, ws: &str, diagram: &str) -> Result<Vec<Value>, StoreError> {
        let mut statement = self
            .tx
            .prepare_cached(
                "SELECT data FROM records WHERE workspace = ?1 AND kind = 'note' AND diagram_id = ?2
                 ORDER BY created, id",
            )
            .map_err(err)?;
        let rows = statement
            .query_map(params![ws, diagram], |row| parse_json(row.get(0)?))
            .map_err(err)?;
        rows.collect::<Result<_, _>>().map_err(err)
    }

    fn put_record(
        &mut self,
        ws: &str,
        record: RecordRef<'_>,
        value: &Value,
    ) -> Result<(), StoreError> {
        self.tx
            .execute(
                "INSERT INTO records (workspace, kind, id, board_id, data, created)
                 VALUES (?1, ?2, ?3, ?4, ?5, (SELECT COALESCE(MAX(seq), 0) FROM ops))
                 ON CONFLICT (workspace, kind, id) DO UPDATE SET board_id = ?4, data = ?5",
                params![
                    ws,
                    record.kind.as_str(),
                    record.id,
                    record.board,
                    value.to_string()
                ],
            )
            .map(drop)
            .map_err(err)
    }

    fn insert_change(&mut self, ws: &str, change: &Change) -> Result<(), StoreError> {
        let author = serde_json::to_string(&change.author).unwrap_or_default();
        self.tx
            .execute(
                "INSERT INTO changes (workspace, id, author, connection, started_at, reverts, work)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                params![
                    ws,
                    change.id,
                    author,
                    change.connection,
                    change.started_at,
                    change.reverts,
                    change.work
                ],
            )
            .map(drop)
            .map_err(err)
    }

    fn change(&self, ws: &str, id: &str) -> Result<Option<Change>, StoreError> {
        self.tx
            .query_row(
                "SELECT id, author, connection, started_at, reverts, work FROM changes
                 WHERE workspace = ?1 AND id = ?2",
                params![ws, id],
                change_from_row,
            )
            .optional()
            .map_err(err)
    }

    fn append_op(&mut self, ws: &str, op: &Op) -> Result<i64, StoreError> {
        self.tx
            .execute(
                "INSERT INTO ops (workspace, change_id, kind, item_id, board_id, field, prev, value, at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                params![
                    ws,
                    op.change,
                    op.kind.as_str(),
                    op.id,
                    op.board,
                    op.field,
                    op.prev.to_string(),
                    op.value.to_string(),
                    op.at
                ],
            )
            .map_err(err)?;
        Ok(self.tx.last_insert_rowid())
    }

    fn ops(&self, ws: &str, change: &str) -> Result<Vec<Op>, StoreError> {
        let mut statement = self
            .tx
            .prepare_cached(&format!(
                "SELECT {OP_COLUMNS} FROM ops WHERE workspace = ?1 AND change_id = ?2 ORDER BY seq"
            ))
            .map_err(err)?;
        let rows = statement
            .query_map(params![ws, change], op_from_row)
            .map_err(err)?;
        rows.collect::<Result<_, _>>().map_err(err)
    }

    fn last_op(
        &self,
        ws: &str,
        kind: RecordKind,
        id: &str,
        field: &str,
    ) -> Result<Option<Op>, StoreError> {
        self.tx
            .query_row(
                &format!(
                    "SELECT {OP_COLUMNS} FROM ops WHERE workspace = ?1 AND kind = ?2
                     AND item_id = ?3 AND field = ?4 ORDER BY seq DESC LIMIT 1"
                ),
                params![ws, kind.as_str(), id, field],
                op_from_row,
            )
            .optional()
            .map_err(err)
    }

    fn last_item_op(&self, ws: &str, kind: RecordKind, id: &str) -> Result<Option<Op>, StoreError> {
        self.tx
            .query_row(
                &format!(
                    "SELECT {OP_COLUMNS} FROM ops WHERE workspace = ?1 AND kind = ?2
                     AND item_id = ?3 ORDER BY seq DESC LIMIT 1"
                ),
                params![ws, kind.as_str(), id],
                op_from_row,
            )
            .optional()
            .map_err(err)
    }

    fn opened(&self, ws: &str) -> Result<Vec<(String, Millis)>, StoreError> {
        let mut statement = self
            .tx
            .prepare_cached("SELECT board_id, opened_at FROM recents WHERE workspace = ?1")
            .map_err(err)?;
        let rows = statement
            .query_map(params![ws], |row| Ok((row.get(0)?, row.get(1)?)))
            .map_err(err)?;
        rows.collect::<Result<_, _>>().map_err(err)
    }

    fn touched(&self, ws: &str) -> Result<Vec<(String, Millis)>, StoreError> {
        let person = serde_json::to_string(&Author::Person)
            .map_err(|error| StoreError(error.to_string()))?;
        let mut statement = self
            .tx
            .prepare_cached(
                "SELECT o.item_id, MAX(o.at) AS last FROM ops o
                 JOIN changes c ON c.workspace = o.workspace AND c.id = o.change_id
                 WHERE o.workspace = ?1 AND o.kind = 'note' AND c.author = ?2
                 GROUP BY o.item_id ORDER BY last DESC, MAX(o.seq) DESC",
            )
            .map_err(err)?;
        let rows = statement
            .query_map(params![ws, person], |row| Ok((row.get(0)?, row.get(1)?)))
            .map_err(err)?;
        rows.collect::<Result<_, _>>().map_err(err)
    }

    fn authors(&self, ws: &str) -> Result<Vec<(Author, u32, Millis)>, StoreError> {
        let mut statement = self
            .tx
            .prepare_cached(
                "SELECT author, COUNT(*), MAX(started_at) FROM changes WHERE workspace = ?1
                 GROUP BY author",
            )
            .map_err(err)?;
        let rows = statement
            .query_map(params![ws], |row| {
                Ok((row.get::<_, String>(0)?, row.get(1)?, row.get(2)?))
            })
            .map_err(err)?;
        let rows: Vec<(String, u32, Millis)> = rows.collect::<Result<_, _>>().map_err(err)?;
        Ok(rows
            .into_iter()
            .filter_map(|(author, count, last)| {
                serde_json::from_str(&author)
                    .ok()
                    .map(|author| (author, count, last))
            })
            .collect())
    }

    fn set_opened(&mut self, ws: &str, board: &str, at: Millis) -> Result<(), StoreError> {
        self.tx
            .execute(
                "INSERT INTO recents (workspace, board_id, opened_at) VALUES (?1, ?2, ?3)
                 ON CONFLICT (workspace, board_id) DO UPDATE SET opened_at = ?3",
                params![ws, board, at],
            )
            .map(drop)
            .map_err(err)
    }

    fn commit(self: Box<Self>) -> Result<(), StoreError> {
        self.tx.commit().map_err(err)
    }
}
