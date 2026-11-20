//! Morgan core: the library shared by the desktop app and `morgan mcp`.
//!
//! Boards and their content are Automerge docs. The store keeps each doc as an
//! append-only log of Automerge change blobs in SQLite (WAL), so the app and
//! `morgan mcp` can both write without a daemon.

use std::path::{Path, PathBuf};

use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};

pub mod board;

use board::{Board, Content, NodeKind, OpenedBoard, TrackedDoc};

pub const VERSION: &str = env!("CARGO_PKG_VERSION");

/// Folder name under the platform data dir (`~/.local/share` on Linux,
/// `~/Library/Application Support` on macOS). Never inside a work repo.
const APP_DIR_NAME: &str = "morgan";
const STORE_FILE_NAME: &str = "morgan.sqlite3";
/// Overrides the data folder; used by tests and for running isolated instances.
pub const DATA_DIR_ENV: &str = "MORGAN_DATA_DIR";

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("no platform data directory found; set {DATA_DIR_ENV}")]
    NoDataDir,
    #[error("cannot create data directory {path}: {source}")]
    CreateDataDir { path: PathBuf, source: std::io::Error },
    #[error("sqlite: {0}")]
    Sqlite(#[from] rusqlite::Error),
    #[error("store schema version {found} is newer than this build supports ({supported})")]
    SchemaTooNew { found: i64, supported: i64 },
    #[error("automerge: {0}")]
    Automerge(#[from] automerge::AutomergeError),
    #[error("malformed document: {0}")]
    MalformedDoc(String),
    #[error("document {0} is not in the store")]
    DocMissing(String),
}

pub type Result<T> = std::result::Result<T, Error>;

pub struct DocChanges {
    pub id: String,
    pub kind: String,
    pub bytes: Vec<u8>,
}

/// Resolves the app data folder, creating it if missing.
pub fn data_dir() -> Result<PathBuf> {
    let dir = match std::env::var_os(DATA_DIR_ENV) {
        Some(custom) => PathBuf::from(custom),
        None => dirs::data_dir().ok_or(Error::NoDataDir)?.join(APP_DIR_NAME),
    };
    std::fs::create_dir_all(&dir)
        .map_err(|source| Error::CreateDataDir { path: dir.clone(), source })?;
    Ok(dir)
}

/// Ordered schema migrations; index + 1 is the schema version it produces.
const MIGRATIONS: &[&str] = &[
    "CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);",
    // Each doc is the concatenation of its change blobs, in `seq` order.
    "CREATE TABLE docs (id TEXT PRIMARY KEY, kind TEXT NOT NULL);
     CREATE TABLE doc_changes (
       seq INTEGER PRIMARY KEY AUTOINCREMENT,
       doc_id TEXT NOT NULL REFERENCES docs(id),
       bytes BLOB NOT NULL
     );
     CREATE INDEX doc_changes_by_doc ON doc_changes (doc_id, seq);",
];

const DEFAULT_BOARD_KEY: &str = "default_board";
const DEFAULT_BOARD_TITLE: &str = "My board";
const SEED_DOC_TITLE: &str = "Getting started";
const SEED_POSTIT_TEXT: &str = "D adds a doc, N a post-it. Drag to move, scroll to pan, ⌘-scroll to zoom.";

pub struct Store {
    conn: Connection,
    path: PathBuf,
}

impl Store {
    /// Opens the store in the default data folder.
    pub fn open_default() -> Result<Self> {
        Self::open(&data_dir()?.join(STORE_FILE_NAME))
    }

    pub fn open(path: &Path) -> Result<Self> {
        let conn = Connection::open(path)?;
        // WAL lets the app and `morgan mcp` read and write the same file concurrently.
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "foreign_keys", true)?;
        conn.busy_timeout(std::time::Duration::from_secs(5))?;
        let mut store = Self { conn, path: path.to_path_buf() };
        store.migrate()?;
        Ok(store)
    }

    fn migrate(&mut self) -> Result<()> {
        let supported = MIGRATIONS.len() as i64;
        let found: i64 = self.conn.pragma_query_value(None, "user_version", |row| row.get(0))?;
        if found > supported {
            return Err(Error::SchemaTooNew { found, supported });
        }
        let tx = self.conn.transaction()?;
        for (index, sql) in MIGRATIONS.iter().enumerate().skip(found as usize) {
            tx.execute_batch(sql)?;
            tx.pragma_update(None, "user_version", index as i64 + 1)?;
        }
        tx.commit()?;
        Ok(())
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    /// Opens the board shown at launch, creating and seeding it on first use.
    pub fn open_default_board(&mut self) -> Result<OpenedBoard> {
        let existing: Option<String> = self
            .conn
            .query_row("SELECT value FROM meta WHERE key = ?1", [DEFAULT_BOARD_KEY], |row| row.get(0))
            .optional()?;
        match existing {
            Some(board_id) => self.open_board(&board_id),
            None => self.create_default_board(),
        }
    }

    fn create_default_board(&mut self) -> Result<OpenedBoard> {
        let mut opened = OpenedBoard { board: Board::create(DEFAULT_BOARD_TITLE)?, contents: Default::default() };
        opened.try_add_node(NodeKind::Doc, SEED_DOC_TITLE, 0.0, 0.0)?;
        opened.try_add_node(NodeKind::PostIt, SEED_POSTIT_TEXT, 340.0, 40.0)?;
        let board_id = opened.board.id().to_owned();
        self.save_with(&mut opened, |tx| {
            tx.execute("INSERT INTO meta (key, value) VALUES (?1, ?2)", params![DEFAULT_BOARD_KEY, board_id])?;
            Ok(())
        })?;
        Ok(opened)
    }

    pub fn open_board(&self, board_id: &str) -> Result<OpenedBoard> {
        let board = Board { tracked: self.load_doc(board_id)? };
        let mut contents = std::collections::HashMap::new();
        for node in board.nodes() {
            if contents.contains_key(&node.content_id) {
                continue;
            }
            let content = Content { tracked: self.load_doc(&node.content_id)? };
            contents.insert(node.content_id, content);
        }
        Ok(OpenedBoard { board, contents })
    }

    fn load_doc(&self, doc_id: &str) -> Result<TrackedDoc> {
        load_doc(&self.conn, doc_id)
    }

    /// Applies a batch of replica changes atomically, registering new content before the board.
    pub fn apply_changes(&mut self, changes: &[DocChanges]) -> Result<()> {
        let tx = self.conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let mut ordered: Vec<_> = changes.iter().collect();
        ordered.sort_by_key(|change| change.kind == "board");
        for change in ordered {
            if !matches!(change.kind.as_str(), "board" | "doc" | "postit") {
                return Err(Error::MalformedDoc("invalid document kind".into()));
            }
            let existing: Option<String> = tx
                .query_row("SELECT kind FROM docs WHERE id = ?1", [&change.id], |row| row.get(0))
                .optional()?;
            if existing.as_deref().is_some_and(|kind| kind != change.kind) {
                return Err(Error::MalformedDoc("document kind mismatch".into()));
            }
            let mut doc = if existing.is_some() {
                load_doc(&tx, &change.id)?.doc
            } else {
                if change.kind == "board" {
                    return Err(Error::DocMissing(change.id.clone()));
                }
                automerge::AutoCommit::new()
            };
            let heads = doc.get_heads();
            if change.bytes.is_empty() {
                return Err(Error::MalformedDoc("empty change data".into()));
            }
            // Incremental loading tolerates truncated input; validate the entire batch first.
            let mut combined = doc.save();
            combined.extend_from_slice(&change.bytes);
            let validated = automerge::Automerge::load(&combined)?;
            if !automerge::ReadDoc::get_missing_deps(&validated, &[]).is_empty() {
                return Err(Error::MalformedDoc("missing change dependencies".into()));
            }
            doc.load_incremental(&change.bytes)?;
            if !doc.get_missing_deps(&[]).is_empty() {
                return Err(Error::MalformedDoc("missing change dependencies".into()));
            }
            let bytes = doc.save_after(&heads);
            if existing.is_none() {
                let content = Content { tracked: TrackedDoc::loaded(change.id.clone(), doc.clone()) };
                if content.kind().map(NodeKind::as_str) != Some(change.kind.as_str()) || bytes.is_empty() {
                    return Err(Error::MalformedDoc("invalid content document".into()));
                }
                tx.execute("INSERT INTO docs (id, kind) VALUES (?1, ?2)", params![change.id, change.kind])?;
            }
            if change.kind == "board" {
                let board = Board { tracked: TrackedDoc::loaded(change.id.clone(), doc) };
                for node in board.nodes() {
                    let exists: bool = tx.query_row(
                        "SELECT EXISTS(SELECT 1 FROM docs WHERE id = ?1 AND kind = ?2)",
                        params![node.content_id, node.kind.as_str()],
                        |row| row.get(0),
                    )?;
                    if !exists {
                        return Err(Error::DocMissing(node.content_id));
                    }
                }
            }
            if !bytes.is_empty() {
                tx.execute("INSERT INTO doc_changes (doc_id, bytes) VALUES (?1, ?2)", params![change.id, bytes])?;
            }
        }
        tx.commit()?;
        Ok(())
    }

    /// Appends every unsaved change of the board and its content docs, atomically.
    pub fn save(&mut self, opened: &mut OpenedBoard) -> Result<()> {
        self.save_with(opened, |_| Ok(()))
    }

    fn save_with(
        &mut self,
        opened: &mut OpenedBoard,
        extra: impl FnOnce(&rusqlite::Transaction<'_>) -> Result<()>,
    ) -> Result<()> {
        let tx = self.conn.transaction()?;
        // Contents first: a board never points at a content doc the store lacks.
        for content in opened.contents.values_mut() {
            let kind = content.kind().map(NodeKind::as_str).unwrap_or("unknown");
            append_changes(&tx, content.tracked_mut(), kind)?;
        }
        append_changes(&tx, opened.board.tracked_mut(), "board")?;
        extra(&tx)?;
        tx.commit()?;
        for content in opened.contents.values_mut() {
            content.tracked_mut().mark_saved();
        }
        opened.board.tracked_mut().mark_saved();
        Ok(())
    }

    pub fn status(&self) -> Result<StoreStatus> {
        Ok(StoreStatus {
            path: self.path.clone(),
            journal_mode: self.conn.pragma_query_value(None, "journal_mode", |row| row.get(0))?,
            schema_version: self.conn.pragma_query_value(None, "user_version", |row| row.get(0))?,
        })
    }
}

fn load_doc(conn: &Connection, doc_id: &str) -> Result<TrackedDoc> {
    let mut statement = conn.prepare_cached("SELECT bytes FROM doc_changes WHERE doc_id = ?1 ORDER BY seq")?;
    let mut rows = statement.query([doc_id])?;
    let mut doc = automerge::AutoCommit::new();
    let mut found = false;
    while let Some(row) = rows.next()? {
        let bytes: Vec<u8> = row.get(0)?;
        doc.load_incremental(&bytes)?;
        found = true;
    }
    if !found {
        return Err(Error::DocMissing(doc_id.to_owned()));
    }
    Ok(TrackedDoc::loaded(doc_id.to_owned(), doc))
}

fn append_changes(tx: &rusqlite::Transaction<'_>, doc: &mut TrackedDoc, kind: &str) -> Result<()> {
    if doc.is_new() {
        tx.execute("INSERT INTO docs (id, kind) VALUES (?1, ?2)", params![doc.id(), kind])?;
    }
    let bytes = doc.unsaved_changes();
    if !bytes.is_empty() {
        tx.execute("INSERT INTO doc_changes (doc_id, bytes) VALUES (?1, ?2)", params![doc.id(), bytes])?;
    }
    Ok(())
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StoreStatus {
    pub path: PathBuf,
    pub journal_mode: String,
    pub schema_version: i64,
}

#[cfg(test)]
mod tests {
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
        let value: String =
            store.conn.query_row("SELECT value FROM meta WHERE key = 'k'", [], |r| r.get(0)).unwrap();
        assert_eq!(value, "v");
    }

    #[test]
    fn refuses_store_from_newer_build() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("s.sqlite3");
        Connection::open(&path).unwrap().pragma_update(None, "user_version", 999).unwrap();
        assert!(matches!(Store::open(&path), Err(Error::SchemaTooNew { found: 999, .. })));
    }
}
