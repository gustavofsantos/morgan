//! Morgan core: the library shared by the desktop app and `morgan mcp`.
//!
//! Boards and their content are Automerge docs. The store keeps each doc as an
//! log of Automerge change blobs and compacted snapshots in SQLite (WAL), so the app and
//! `morgan mcp` can both write without a daemon.

#[cfg(all(debug_assertions, feature = "dev-fixtures"))]
pub mod dev_fixture;

use std::path::{Path, PathBuf};

use automerge::{ObjType, ROOT, ReadDoc, transaction::Transactable};
use rusqlite::{Connection, OptionalExtension, Transaction, TransactionBehavior, params};

pub mod attribution;
pub mod blobs;
pub mod blocks;
pub mod board;
pub mod board_log;
pub mod board_text;
pub mod boards;
pub mod changes;
pub mod components;
pub mod conflicts;
pub mod connectors;
pub mod doc_link;
pub mod doc_markdown;
pub mod fractional;
mod indexer;
pub mod item_tags;
pub mod knowledge;
pub mod library;
mod live_log;
pub mod presence;
pub mod removal;
pub mod revert;
pub mod sessions;
pub mod settings;
pub mod shapes;
mod tables;
pub mod tags;
pub mod terminals;
pub mod threads;
pub mod todo;
mod untagged;

pub use boards::{BoardSummary, PlacedNode};
pub use live_log::BoardChanges;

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
    CreateDataDir {
        path: PathBuf,
        source: std::io::Error,
    },
    #[error("sqlite: {0}")]
    Sqlite(#[from] rusqlite::Error),
    #[error("store schema version {found} is newer than this build supports ({supported})")]
    SchemaTooNew { found: i64, supported: i64 },
    #[error("automerge: {0}")]
    Automerge(#[from] automerge::AutomergeError),
    #[error("invalid board edit: {0}")]
    InvalidBoardEdit(String),
    /// An item tool call refused before writing anything: which item (by index) and which field.
    #[error("item {index}: {field} {message}")]
    InvalidItem {
        index: usize,
        field: String,
        message: String,
    },
    #[error("invalid tag: {0}")]
    InvalidTag(String),
    #[error("malformed document: {0}")]
    MalformedDoc(String),
    #[error("document {0} is not in the store")]
    DocMissing(String),
    #[error("changes to document {doc_id} depend on {count} change(s) the core does not have")]
    MissingDeps { doc_id: String, count: usize },
    #[error("session not found")]
    SessionMissing,
    #[error("session transcript changed: expected sequence {expected}, found {actual}")]
    SessionSequenceConflict { expected: i64, actual: i64 },
    #[error("invalid session data")]
    InvalidSessionData,
    #[error("terminal not found")]
    TerminalMissing,
    #[error("invalid terminal: {0}")]
    InvalidTerminal(String),
    /// A blob hash that is not 64 lowercase hex characters, or a blob without a MIME type.
    #[error("invalid blob: {0}")]
    InvalidBlob(String),
    #[error("blob {0} is not in the store")]
    BlobMissing(String),
    #[error("blob file {path}: {source}")]
    BlobIo {
        path: PathBuf,
        source: std::io::Error,
    },
}

pub type Result<T> = std::result::Result<T, Error>;

/// Resolves the app data folder (`MORGAN_DATA_DIR`, then the config file's `data_dir`,
/// then the platform default), creating it if missing.
pub fn data_dir() -> Result<PathBuf> {
    let env = settings::Env::from_process();
    let loaded = settings::config_path(&env)
        .map(|path| settings::load(&path))
        .ok();
    if let Some(error) = loaded.as_ref().and_then(|l| l.error.as_deref()) {
        tracing::warn!(%error, "settings.invalid; using defaults");
    }
    let (dir, _) =
        settings::resolve_data_dir(&env, &loaded.map(|l| l.settings).unwrap_or_default())?;
    std::fs::create_dir_all(&dir).map_err(|source| Error::CreateDataDir {
        path: dir.clone(),
        source,
    })?;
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
    "ALTER TABLE docs ADD COLUMN compacted_at INTEGER;",
    "CREATE TABLE presence (
       doc_id TEXT NOT NULL REFERENCES docs(id), session_id TEXT NOT NULL,
       writer_name TEXT NOT NULL, block_id TEXT NOT NULL,
       anchor INTEGER NOT NULL, head INTEGER NOT NULL, updated_at INTEGER NOT NULL,
       PRIMARY KEY (doc_id, session_id)
     );
     CREATE INDEX presence_expiry ON presence (updated_at);",
    "CREATE TABLE sessions (
       id TEXT PRIMARY KEY, title TEXT NOT NULL, state TEXT NOT NULL,
       agent_settings TEXT NOT NULL, created_at INTEGER NOT NULL, archived_at INTEGER
     );
     CREATE TABLE session_items (
       session_id TEXT NOT NULL REFERENCES sessions(id), seq INTEGER NOT NULL,
       kind TEXT NOT NULL, payload TEXT NOT NULL,
       PRIMARY KEY (session_id, seq)
     );
     CREATE TRIGGER session_items_no_update BEFORE UPDATE ON session_items
       BEGIN SELECT RAISE(ABORT, 'session items are append-only'); END;
     CREATE TRIGGER session_items_no_delete BEFORE DELETE ON session_items
       BEGIN SELECT RAISE(ABORT, 'session items are append-only'); END;",
    // Source data, not a derived index: what each agent turn started from and ended at, per doc.
    "CREATE TABLE turn_heads (
       session_id TEXT NOT NULL, turn INTEGER NOT NULL,
       doc_id TEXT NOT NULL REFERENCES docs(id),
       heads_before TEXT NOT NULL, heads_after TEXT NOT NULL,
       PRIMARY KEY (session_id, turn, doc_id)
     );",
    // Ephemeral like `presence`: the blocks and nodes an agent wrote to in the last few seconds.
    "CREATE TABLE agent_activity (
       session_id TEXT NOT NULL, doc_id TEXT NOT NULL, target_id TEXT NOT NULL,
       writer_name TEXT NOT NULL, updated_at INTEGER NOT NULL,
       PRIMARY KEY (session_id, doc_id, target_id)
     );
     CREATE TABLE dismissed_conflicts (
       doc_id TEXT NOT NULL REFERENCES docs(id), block_id TEXT NOT NULL, agent_hash TEXT NOT NULL,
       PRIMARY KEY (doc_id, block_id, agent_hash)
     );",
    // Board records as an append-only op log (docs/data-model.md, "Board op log"). `seq` comes
    // from the shared change sequence (see `board_log::sequence`), so it is not AUTOINCREMENT here.
    "CREATE TABLE board_ops (
       seq INTEGER PRIMARY KEY,
       board_id TEXT NOT NULL,
       record_id TEXT NOT NULL,
       record_type TEXT NOT NULL,
       \"set\" TEXT NOT NULL,
       prev TEXT NOT NULL,
       batch_id TEXT NOT NULL,
       actor TEXT NOT NULL,
       message TEXT,
       ts INTEGER NOT NULL
     );
     CREATE INDEX board_ops_by_board ON board_ops (board_id, seq);
     CREATE INDEX board_ops_by_batch ON board_ops (batch_id);
     CREATE TABLE board_snapshots (
       board_id TEXT NOT NULL,
       seq INTEGER NOT NULL,
       records TEXT NOT NULL,
       PRIMARY KEY (board_id, seq)
     );",
    // The cutover (#178): every Automerge board moves onto the op log in the same transaction as
    // this version bump (see `migrate`), so an older build refuses the store instead of writing
    // board changes nobody reads.
    "SELECT 1;",
    // Content-addressed files (#145): the bytes live in `<data_dir>/blobs/<sha256>`; this row says
    // what they are. Never deleted. `IF NOT EXISTS`: tests replay later migrations on a store.
    "CREATE TABLE IF NOT EXISTS blobs (
       hash TEXT PRIMARY KEY,
       size INTEGER NOT NULL,
       mime TEXT NOT NULL,
       name TEXT NOT NULL,
       created_at INTEGER NOT NULL
     );",
    // A session's token totals (#73), JSON owned by the agent loop. Source data, like the
    // transcript. `IF NOT EXISTS`: tests replay later migrations on a store.
    "CREATE TABLE IF NOT EXISTS session_usage (
       session_id TEXT PRIMARY KEY REFERENCES sessions(id),
       usage TEXT NOT NULL
     );",
    // Terminals (#182): machine-local rows a `terminal` node points at. The folder is a path on
    // this machine, so it never goes into a board's op log or a CRDT, and `morgan mcp` never reads
    // it (#180). `IF NOT EXISTS`: tests replay later migrations on a store.
    "CREATE TABLE IF NOT EXISTS terminals (
       id TEXT PRIMARY KEY,
       folder TEXT NOT NULL,
       shell TEXT NOT NULL,
       cols INTEGER NOT NULL,
       rows INTEGER NOT NULL,
       title TEXT NOT NULL,
       state TEXT NOT NULL,
       exit_code INTEGER,
       last_screen TEXT,
       created_at INTEGER NOT NULL,
       ended_at INTEGER,
       archived_at INTEGER
     );",
];

/// The migration whose step also moves every board onto the op log (index into `MIGRATIONS`).
/// It was the last migration when it landed; later migrations append after it.
const BOARD_CUTOVER_MIGRATION: usize = 8;
const _: () = assert!(MIGRATIONS.len() > BOARD_CUTOVER_MIGRATION);

const COMPACTION_THRESHOLD: i64 = 500;
pub(crate) const DEFAULT_BOARD_KEY: &str = "default_board";
pub(crate) const DEFAULT_BOARD_TITLE: &str = "My board";
pub(crate) const SEED_DOC_TITLE: &str = "Getting started";
pub(crate) const SEED_POSTIT_TEXT: &str =
    "D adds a doc, N a post-it. Drag to move, scroll to pan, ⌘-scroll to zoom.";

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
        conn.busy_timeout(std::time::Duration::from_secs(5))?;
        // WAL lets the app and `morgan mcp` read and write the same file concurrently.
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "foreign_keys", true)?;
        let mut store = Self {
            conn,
            path: path.to_path_buf(),
        };
        store.migrate()?;
        Ok(store)
    }

    fn migrate(&mut self) -> Result<()> {
        let supported = MIGRATIONS.len() as i64;
        let found: i64 = self
            .conn
            .pragma_query_value(None, "user_version", |row| row.get(0))?;
        if found == supported {
            return Ok(());
        }
        // Another process can migrate the database while this one waits for the lock.
        let tx = self
            .conn
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let found: i64 = tx.pragma_query_value(None, "user_version", |row| row.get(0))?;
        if found > supported {
            return Err(Error::SchemaTooNew { found, supported });
        }
        for (index, sql) in MIGRATIONS.iter().enumerate().skip(found as usize) {
            tx.execute_batch(sql)?;
            if index == 3 {
                initialize_legacy_threads(&tx)?;
            }
            if index == BOARD_CUTOVER_MIGRATION {
                board_log::migrate::migrate_all_in(&tx)?;
            }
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
        let _span = tracing::info_span!("core.open_default_board").entered();
        if let Some(board_id) = self.default_board_id()? {
            return self.open_board(&board_id);
        }
        match self.create_default_board() {
            Err(Error::Sqlite(err))
                if err.sqlite_error_code() == Some(rusqlite::ErrorCode::ConstraintViolation) =>
            {
                // Another process may have seeded the first board after our read.
                let board_id = self.default_board_id()?.ok_or(Error::Sqlite(err))?;
                self.open_board(&board_id)
            }
            result => result,
        }
    }

    fn default_board_id(&self) -> Result<Option<String>> {
        Ok(self
            .conn
            .query_row(
                "SELECT value FROM meta WHERE key = ?1",
                [DEFAULT_BOARD_KEY],
                |row| row.get(0),
            )
            .optional()?)
    }

    fn create_default_board(&mut self) -> Result<OpenedBoard> {
        let mut opened = OpenedBoard {
            board: Board::create(DEFAULT_BOARD_TITLE)?,
            contents: Default::default(),
        };
        opened.create_node(NodeKind::Doc, SEED_DOC_TITLE, 0.0, 0.0)?;
        opened.create_node(NodeKind::PostIt, SEED_POSTIT_TEXT, 340.0, 40.0)?;
        let board_id = opened.board.id().to_owned();
        self.save_with(&mut opened, |tx| {
            tx.execute(
                "INSERT INTO meta (key, value) VALUES (?1, ?2)",
                params![DEFAULT_BOARD_KEY, board_id],
            )?;
            Ok(())
        })?;
        Ok(opened)
    }

    pub fn open_board(&self, board_id: &str) -> Result<OpenedBoard> {
        let _span = tracing::info_span!("core.open_board", board_id).entered();
        let is_board: bool = self.conn.query_row(
            "SELECT EXISTS (SELECT 1 FROM docs WHERE id = ?1 AND kind = 'board')",
            [board_id],
            |row| row.get(0),
        )?;
        if !is_board {
            return Err(Error::DocMissing(board_id.to_owned()));
        }
        let board = Board {
            tracked: self.load_doc(board_id)?,
        };
        let mut contents = std::collections::HashMap::new();
        for node in board.nodes() {
            if node.kind.spec().content == components::ContentSource::None
                || contents.contains_key(&node.content_id)
            {
                continue;
            }
            let content = Content {
                tracked: self.load_doc(&node.content_id)?,
            };
            contents.insert(node.content_id, content);
        }
        Ok(OpenedBoard { board, contents })
    }

    fn load_doc(&self, doc_id: &str) -> Result<TrackedDoc> {
        Ok(TrackedDoc::loaded(
            doc_id.to_owned(),
            replay_doc(&self.conn, doc_id)?,
        ))
    }

    /// Applies change blobs from the UI replica to the core's copy of an opened
    /// board, then stores what is new, all in one transaction.
    ///
    /// `changes` maps a doc id (the board or a content doc) to Automerge
    /// incremental bytes (`saveSince` in JS). A content doc the core has never
    /// seen is registered in `docs` before the board change that points at it.
    /// Sending the same blob again stores nothing, so the UI can retry freely.
    /// On error nothing is stored and the opened board is unchanged.
    pub fn apply_changes(
        &mut self,
        opened: &mut OpenedBoard,
        changes: &[(String, Vec<u8>)],
    ) -> Result<()> {
        let _span = tracing::info_span!("core.apply_changes", docs = changes.len()).entered();
        // Validate every doc on a copy first, so one bad blob changes nothing.
        let mut board = None;
        let mut contents: Vec<Content> = Vec::new();
        let mut existing_postits = std::collections::HashSet::new();
        for (doc_id, bytes) in changes {
            let _apply =
                tracing::debug_span!("automerge.apply", doc_id, bytes = bytes.len()).entered();
            if doc_id == opened.board.id() {
                let tracked =
                    board.get_or_insert_with(|| TrackedDoc::clone_of(&opened.board.tracked));
                tracked.apply_incremental(bytes)?;
            } else if let Some(index) = contents.iter().position(|c| c.id() == doc_id) {
                contents[index].tracked.apply_incremental(bytes)?;
            } else if let Some(content) = opened.contents.get(doc_id) {
                if content.kind() == Some(NodeKind::PostIt) {
                    existing_postits.insert(doc_id.clone());
                }
                let mut copy = Content {
                    tracked: TrackedDoc::clone_of(&content.tracked),
                };
                copy.tracked.apply_incremental(bytes)?;
                contents.push(copy);
            } else if self.doc_exists(doc_id)? {
                // Stored but not on this board (e.g. a write retried after the node was removed).
                let mut loaded = Content {
                    tracked: self.load_doc(doc_id)?,
                };
                if loaded.kind() == Some(NodeKind::PostIt) {
                    existing_postits.insert(doc_id.clone());
                }
                loaded.tracked.apply_incremental(bytes)?;
                contents.push(loaded);
            } else {
                contents.push(Content::from_incoming(doc_id, bytes)?);
            }
        }
        // Save into a staged copy and swap it in only after the commit.
        let mut staged = OpenedBoard {
            board: Board {
                tracked: board.unwrap_or_else(|| TrackedDoc::clone_of(&opened.board.tracked)),
            },
            contents: contents
                .into_iter()
                .map(|c| (c.id().to_owned(), c))
                .collect(),
        };
        // A post-it the UI converted in place: to a document, or to a todo list (#167).
        let promoted: Vec<(String, NodeKind)> = existing_postits
            .into_iter()
            .filter_map(|id| {
                let kind = staged.contents.get(&id)?.kind()?;
                (kind != NodeKind::PostIt).then_some((id, kind))
            })
            .collect();
        self.save_with(&mut staged, |tx| {
            for (id, kind) in &promoted {
                sync_content_placements(tx, id, *kind)?;
            }
            Ok(())
        })?;
        opened.board = staged.board;
        opened.contents.extend(staged.contents);
        Ok(())
    }

    /// Counts distinct boards other than the current board with an active placement.
    pub fn other_board_count(&self, content_id: &str, current_board: &str) -> Result<usize> {
        let mut statement = self
            .conn
            .prepare("SELECT id FROM docs WHERE kind = 'board' AND id != ?1")?;
        let mut count = 0;
        for id in statement.query_map([current_board], |row| row.get::<_, String>(0))? {
            let id = id?;
            if board_log::write::has_ops(&self.conn, &id)? {
                count += usize::from(self.op_board_places(&id, content_id)?);
                continue;
            }
            let board = Board {
                tracked: self.load_doc(&id)?,
            };
            count += usize::from(
                board
                    .nodes()
                    .iter()
                    .any(|node| node.content_id == content_id),
            );
        }
        Ok(count)
    }

    /// Reads a document by content ID, independently of its board placements.
    pub fn open_doc(&self, doc_id: &str) -> Result<Content> {
        self.open_content(doc_id, NodeKind::Doc)
    }

    /// Reads a todo list (#167) by content ID.
    pub fn open_todo(&self, doc_id: &str) -> Result<Content> {
        self.open_content(doc_id, NodeKind::Todo)
    }

    fn open_content(&self, doc_id: &str, kind: NodeKind) -> Result<Content> {
        let content = Content {
            tracked: self.load_doc(doc_id)?,
        };
        if content.kind() == Some(kind) {
            Ok(content)
        } else {
            Err(Error::InvalidBoardEdit(format!(
                "{doc_id} is not a {}",
                kind.spec().noun
            )))
        }
    }

    /// Applies a batch against the caller's revision, then merges it into the latest
    /// store revision under the same write transaction. A failed batch is discarded.
    pub fn edit_doc<T>(
        &mut self,
        doc_id: &str,
        base_heads: Option<&[String]>,
        edit: impl FnOnce(&mut Content) -> Result<T>,
    ) -> Result<(T, Content)> {
        self.edit_content(doc_id, NodeKind::Doc, base_heads, edit)
    }

    /// [`Store::edit_doc`] for a todo list (#167).
    pub fn edit_todo<T>(
        &mut self,
        doc_id: &str,
        base_heads: Option<&[String]>,
        edit: impl FnOnce(&mut Content) -> Result<T>,
    ) -> Result<(T, Content)> {
        self.edit_content(doc_id, NodeKind::Todo, base_heads, edit)
    }

    fn edit_content<T>(
        &mut self,
        doc_id: &str,
        kind: NodeKind,
        base_heads: Option<&[String]>,
        edit: impl FnOnce(&mut Content) -> Result<T>,
    ) -> Result<(T, Content)> {
        let tx = self
            .conn
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let mut latest = Content {
            tracked: TrackedDoc::loaded(doc_id.to_owned(), replay_doc(&tx, doc_id)?),
        };
        if latest.kind() != Some(kind) {
            return Err(Error::InvalidBoardEdit(format!(
                "{doc_id} is not a {}",
                kind.spec().noun
            )));
        }
        let result = if let Some(base_heads) = base_heads {
            let invalid_heads = || {
                Error::InvalidBoardEdit("base_heads must name a known document revision".to_owned())
            };
            if base_heads.is_empty() {
                return Err(invalid_heads());
            }
            let heads = base_heads
                .iter()
                .map(|hash| hash.parse())
                .collect::<std::result::Result<Vec<_>, _>>()
                .map_err(|_| invalid_heads())?;
            let base = latest
                .tracked
                .doc_mut()
                .fork_at(&heads)
                .map_err(|_| invalid_heads())?;
            let mut branch = Content {
                tracked: TrackedDoc::loaded(doc_id.to_owned(), base),
            };
            let result = edit(&mut branch)?;
            // Merging closes the branch's pending ops without a message, so commit them first.
            branch.tracked.stamp_pending();
            latest.tracked.doc_mut().merge(branch.tracked.doc_mut())?;
            result
        } else {
            edit(&mut latest)?
        };
        append_changes(&tx, &mut latest.tracked, "doc", &mut Appended::default())?;
        tx.commit()?;
        latest.tracked.mark_saved();
        Ok((result, latest))
    }

    fn doc_exists(&self, doc_id: &str) -> Result<bool> {
        Ok(self.conn.query_row(
            "SELECT EXISTS (SELECT 1 FROM docs WHERE id = ?1)",
            [doc_id],
            |row| row.get(0),
        )?)
    }

    /// Appends every unsaved change of the board and its content docs, atomically.
    pub fn save(&mut self, opened: &mut OpenedBoard) -> Result<()> {
        let _span = tracing::info_span!("core.save").entered();
        self.save_with(opened, |_| Ok(()))
    }

    /// Promotes a shared post-it and updates every active board placement that references it.
    /// The content and all affected board changes are appended in one SQLite transaction.
    pub fn promote_postit(&mut self, content_id: &str) -> Result<()> {
        let tx = self
            .conn
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let mut content = Content {
            tracked: TrackedDoc::loaded(content_id.to_owned(), replay_doc(&tx, content_id)?),
        };
        if !content.promote_postit()? {
            return Err(Error::InvalidBoardEdit(format!(
                "{content_id} is not a post-it"
            )));
        }
        let mut appended = Appended::default();
        append_changes(&tx, content.tracked_mut(), "doc", &mut appended)?;
        sync_content_placements(&tx, content_id, NodeKind::Doc)?;
        tx.commit()?;
        Ok(())
    }

    fn save_with(
        &mut self,
        opened: &mut OpenedBoard,
        extra: impl FnOnce(&rusqlite::Transaction<'_>) -> Result<()>,
    ) -> Result<()> {
        let span = tracing::info_span!(
            "store.write_tx",
            docs = tracing::field::Empty,
            bytes = tracing::field::Empty
        );
        let _entered = span.enter();
        let tx = self.conn.transaction()?;
        let mut appended = Appended::default();
        // Contents first: a board never points at a content doc the store lacks.
        for content in opened.contents.values_mut() {
            let kind = content.kind().map(NodeKind::as_str).unwrap_or("unknown");
            append_changes(&tx, content.tracked_mut(), kind, &mut appended)?;
        }
        append_changes(&tx, opened.board.tracked_mut(), "board", &mut appended)?;
        extra(&tx)?;
        tx.commit()?;
        span.record("docs", appended.docs);
        span.record("bytes", appended.bytes);
        // One event per commit, after it is visible, so an agent can match this `seq` to the app's apply.
        if let Some((first, last)) = appended.seq {
            tracing::info!(
                seq_first = first,
                seq_last = last,
                docs = appended.docs,
                "doc_changes.append"
            );
        }
        for content in opened.contents.values_mut() {
            content.tracked_mut().mark_saved();
        }
        opened.board.tracked_mut().mark_saved();
        Ok(())
    }

    pub fn status(&self) -> Result<StoreStatus> {
        Ok(StoreStatus {
            path: self.path.clone(),
            journal_mode: self
                .conn
                .pragma_query_value(None, "journal_mode", |row| row.get(0))?,
            schema_version: self
                .conn
                .pragma_query_value(None, "user_version", |row| row.get(0))?,
        })
    }
}

fn initialize_legacy_threads(tx: &rusqlite::Transaction<'_>) -> Result<()> {
    let mut statement = tx.prepare(&format!(
        "SELECT id FROM docs WHERE kind IN {}",
        components::content_kinds_sql()
    ))?;
    let mut appended = Appended::default();
    for id in statement.query_map([], |row| row.get::<_, String>(0))? {
        let id = id?;
        let mut content = Content {
            tracked: TrackedDoc::loaded(id.clone(), replay_doc(tx, &id)?),
        };
        if content.kind() != Some(NodeKind::Doc) {
            continue;
        }
        let doc = content.tracked.doc_mut();
        if doc.get(ROOT, "threads")?.is_none() {
            doc.put_object(ROOT, "threads", ObjType::Map)?;
            append_changes(tx, content.tracked_mut(), "doc", &mut appended)?;
        }
    }
    Ok(())
}

fn sync_content_placements(
    tx: &rusqlite::Transaction<'_>,
    content_id: &str,
    kind: NodeKind,
) -> Result<()> {
    tx.execute(
        "UPDATE docs SET kind = ?2 WHERE id = ?1",
        params![content_id, kind.as_str()],
    )?;
    let mut statement = tx.prepare("SELECT id FROM docs WHERE kind = 'board' ORDER BY id")?;
    let mut appended = Appended::default();
    for id in statement.query_map([], |row| row.get::<_, String>(0))? {
        let id = id?;
        // A board on the op log is no longer written as an Automerge doc.
        if board_log::write::has_ops(tx, &id)? {
            continue;
        }
        let mut board = Board {
            tracked: TrackedDoc::loaded(id.clone(), replay_doc(tx, &id)?),
        };
        if board.promote_content(content_id, kind)? {
            append_changes(tx, board.tracked_mut(), "board", &mut appended)?;
        }
    }
    board_log::items::promote_on_op_boards(tx, content_id, kind)
}

pub(crate) fn replay_doc(conn: &Connection, doc_id: &str) -> Result<automerge::AutoCommit> {
    let mut statement =
        conn.prepare_cached("SELECT bytes FROM doc_changes WHERE doc_id = ?1 ORDER BY seq")?;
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
    Ok(doc)
}

/// What one write transaction appended to `doc_changes`.
/// A board moved onto the op log (#148) keeps its Automerge bytes, but they are never written
/// again: a change there would be lost to every reader of the records.
fn refuse_migrated_board(tx: &Transaction<'_>, doc_id: &str, kind: &str) -> Result<()> {
    if kind != "board" {
        return Ok(());
    }
    let migrated = match board_log::write::has_ops(tx, doc_id) {
        // A store still on a schema from before the op log has no migrated board.
        Err(Error::Sqlite(error)) if error.to_string().contains("no such table") => false,
        other => other?,
    };
    if migrated {
        return Err(Error::InvalidBoardEdit(format!(
            "board {doc_id} moved to the op log; its Automerge doc is no longer written"
        )));
    }
    Ok(())
}

#[derive(Default)]
pub(crate) struct Appended {
    docs: usize,
    bytes: usize,
    /// Lowest and highest `seq` written.
    seq: Option<(i64, i64)>,
}

pub(crate) fn append_changes(
    tx: &Transaction<'_>,
    doc: &mut TrackedDoc,
    kind: &str,
    appended: &mut Appended,
) -> Result<()> {
    let _span = tracing::debug_span!("automerge.save", doc_id = doc.id()).entered();
    if doc.is_new() {
        tx.execute(
            "INSERT INTO docs (id, kind) VALUES (?1, ?2)",
            params![doc.id(), kind],
        )?;
    }
    doc.stamp_pending();
    let bytes = doc.unsaved_changes();
    if !bytes.is_empty() {
        refuse_migrated_board(tx, doc.id(), kind)?;
        if let Some(attribution) = attribution::current()
            && let Some(turn) = &attribution.turn
        {
            let after = doc.heads();
            let before = doc.saved_heads().to_vec();
            attribution::record_turn_heads(tx, turn, doc.id(), &before, &after)?;
            let doc_id = doc.id().to_owned();
            changes::record_activity(
                tx,
                &turn.session_id,
                &attribution.writer,
                &doc_id,
                doc.doc_mut(),
                &before,
                &after,
            )?;
        }
        tx.execute(
            "INSERT INTO doc_changes (doc_id, bytes) VALUES (?1, ?2)",
            params![doc.id(), bytes],
        )?;
        compact_if_needed(tx, doc.id())?;
        // After compaction, the last row is the snapshot that replaced the appended one.
        let seq = tx.last_insert_rowid();
        appended.docs += 1;
        appended.bytes += bytes.len();
        appended.seq = Some(
            appended
                .seq
                .map_or((seq, seq), |(first, last)| (first.min(seq), last.max(seq))),
        );
    }
    Ok(())
}

fn compact_if_needed(tx: &Transaction<'_>, doc_id: &str) -> Result<()> {
    let over_limit: bool = tx.query_row(
        "SELECT EXISTS (
           SELECT 1 FROM doc_changes WHERE doc_id = ?1 LIMIT 1 OFFSET ?2
         )",
        params![doc_id, COMPACTION_THRESHOLD],
        |row| row.get(0),
    )?;
    if !over_limit {
        return Ok(());
    }

    let span = tracing::info_span!(
        "store.compaction",
        doc_id,
        rows_folded = tracing::field::Empty,
        bytes_before = tracing::field::Empty,
        bytes_after = tracing::field::Empty
    );
    let _entered = span.enter();
    // The append already holds the SQLite write lock. Replay the store rather than the
    // caller's replica, which might not have seen another process's latest changes.
    let mut doc = replay_doc(tx, doc_id)?;
    let missing = doc.get_missing_deps(&[]);
    if !missing.is_empty() {
        return Err(Error::MissingDeps {
            doc_id: doc_id.to_owned(),
            count: missing.len(),
        });
    }
    let snapshot = doc.save();
    let (rows, bytes_before): (i64, i64) = tx.query_row(
        "SELECT COUNT(*), COALESCE(SUM(LENGTH(bytes)), 0) FROM doc_changes WHERE doc_id = ?1",
        [doc_id],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;
    span.record("rows_folded", rows);
    span.record("bytes_before", bytes_before);
    span.record("bytes_after", snapshot.len());
    tx.execute("DELETE FROM doc_changes WHERE doc_id = ?1", [doc_id])?;
    // A fresh sequence lets a poller merge the snapshot even if it missed any removed rows.
    tx.execute(
        "INSERT INTO doc_changes (doc_id, bytes) VALUES (?1, ?2)",
        params![doc_id, snapshot],
    )?;
    tx.execute(
        "UPDATE docs SET compacted_at = unixepoch() WHERE id = ?1",
        [doc_id],
    )?;
    Ok(())
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StoreStatus {
    pub path: PathBuf,
    pub journal_mode: String,
    pub schema_version: i64,
}

#[cfg(test)]
mod compaction_tests;

#[cfg(test)]
mod doc_link_tests;

#[cfg(test)]
mod doc_markdown_tests;

#[cfg(test)]
mod blocks_tests;

#[cfg(test)]
mod tests;

#[cfg(test)]
mod threads_tests;

#[cfg(test)]
mod presence_tests;

#[cfg(test)]
mod indexer_tests;

#[cfg(test)]
mod boards_tests;

#[cfg(test)]
mod tags_tests;

#[cfg(test)]
mod untagged_tests;

#[cfg(test)]
mod item_tags_tests;

#[cfg(test)]
mod library_tests;

#[cfg(test)]
mod knowledge_tests;

#[cfg(test)]
mod blobs_tests;
#[cfg(test)]
mod board_log_boards_tests;
#[cfg(test)]
mod board_log_history_tests;
#[cfg(test)]
mod board_log_index_tests;
#[cfg(test)]
mod board_log_migrate_tests;
#[cfg(test)]
mod board_log_tags_tests;
#[cfg(test)]
mod board_log_tests;
#[cfg(test)]
mod board_log_turn_tests;
#[cfg(test)]
mod components_tests;
#[cfg(test)]
mod removal_tests;
#[cfg(test)]
mod session_node_tests;
#[cfg(test)]
mod terminals_tests;
#[cfg(test)]
mod todo_tests;
