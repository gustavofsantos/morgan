//! Derived tables, kept up to date from the change log.
//!
//! Every write appends rows to `doc_changes`. A catch-up reads the rows past `meta.indexed_seq`,
//! recomputes the derived rows they affect and moves the watermark, all in one IMMEDIATE
//! transaction. Readers catch up before they query, so a write made by another process (the app
//! or `morgan mcp`) is visible to them. Nothing else writes derived tables.
//!
//! Recomputing is per doc: an item's rows come from reloading the whole doc. A compaction replaces
//! a doc's rows with one snapshot that has a fresh, higher `seq`, so the same reload covers it.

use rusqlite::{Connection, OptionalExtension, Transaction, TransactionBehavior, params};

use automerge::AutoCommit;

use crate::board_log::{index as op_boards, sequence};
use crate::library::{index_board, index_content};
use crate::tags::{self, TagIndex};
use crate::{Result, Store, replay_doc};

/// Bump when a derived table's shape or the rules that fill it change. The next catch-up then
/// drops every derived table and rebuilds from `seq` 0.
pub(crate) const INDEX_VERSION: i64 = 3;

const INDEX_VERSION_KEY: &str = "index_version";
const INDEXED_SEQ_KEY: &str = "indexed_seq";

/// Every derived table. A rebuild drops them all; add new ones here and in `DERIVED_SCHEMA`.
const DERIVED_TABLES: &[&str] = &["taggings", "tag_paths", "library", "placements", "search"];

const DERIVED_SCHEMA: &str = "
    CREATE TABLE tag_paths (
      tag_id TEXT PRIMARY KEY,
      parent_id TEXT,
      path TEXT NOT NULL
    );
    CREATE INDEX tag_paths_by_parent ON tag_paths (parent_id);
    CREATE INDEX tag_paths_by_path ON tag_paths (path);
    CREATE TABLE taggings (
      target_id TEXT NOT NULL,
      target_kind TEXT NOT NULL,
      tag_id TEXT NOT NULL,
      PRIMARY KEY (target_id, tag_id)
    );
    CREATE INDEX taggings_by_tag ON taggings (tag_id);
    CREATE TABLE library (
      content_id TEXT NOT NULL UNIQUE,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      archived_at INTEGER
    );
    CREATE INDEX library_by_updated ON library (updated_at);
    CREATE TABLE placements (
      content_id TEXT NOT NULL,
      board_id TEXT NOT NULL,
      node_id TEXT NOT NULL,
      PRIMARY KEY (board_id, node_id)
    );
    CREATE INDEX placements_by_content ON placements (content_id);
    -- Rows share their rowid with `library`, so a doc's search row is found without a scan.
    CREATE VIRTUAL TABLE search USING fts5 (
      title, body, tokenize = 'unicode61 remove_diacritics 2'
    );
";

/// The kinds of doc that carry `tag_ids` and get taggings.
const ITEM_KINDS: &str = "('board', 'doc', 'postit')";

fn is_item_kind(kind: &str) -> bool {
    matches!(kind, "board" | "doc" | "postit")
}

impl Store {
    /// Brings the derived tables up to the latest change in the log.
    pub fn catch_up_index(&mut self) -> Result<()> {
        let tx = self
            .conn
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        catch_up(&tx)?;
        tx.commit()?;
        Ok(())
    }

    /// Drops every derived table and replays the whole log from `seq` 0.
    pub fn rebuild_index(&mut self) -> Result<()> {
        let tx = self
            .conn
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        reset(&tx)?;
        catch_up(&tx)?;
        tx.commit()?;
        Ok(())
    }
}

fn catch_up(tx: &Transaction<'_>) -> Result<()> {
    let _span = tracing::debug_span!("index.catch_up").entered();
    ensure_schema(tx)?;
    let from = indexed_seq(tx)?;
    let latest = sequence::latest_seq(tx)?;
    if latest <= from {
        return Ok(());
    }
    let touched: Vec<(String, String)> = {
        let mut statement = tx.prepare(
            "SELECT d.id, d.kind FROM docs d
             WHERE d.id IN (SELECT doc_id FROM doc_changes WHERE seq > ?1 AND seq <= ?2)
               AND NOT EXISTS (SELECT 1 FROM board_ops b WHERE b.board_id = d.id)
             ORDER BY d.id",
        )?;
        statement
            .query_map(params![from, latest], |row| Ok((row.get(0)?, row.get(1)?)))?
            .collect::<std::result::Result<_, _>>()?
    };
    let index = tags::load_index(tx)?;
    let tags_changed = touched.iter().any(|(_, kind)| kind == "tags");
    // A tag change (a merge, an archive, a move) can change the taggings of items whose docs
    // were not touched, so the tree and every item's taggings are recomputed. The library,
    // placements and search rows depend only on the doc itself, so only touched docs redo them.
    let items: Vec<(String, String)> = if tags_changed {
        tags::write_tag_paths(tx, &index)?;
        tx.execute("DELETE FROM taggings", [])?;
        let mut statement = tx.prepare(&format!(
            "SELECT id, kind FROM docs WHERE kind IN {ITEM_KINDS}
               AND NOT EXISTS (SELECT 1 FROM board_ops b WHERE b.board_id = docs.id)
             ORDER BY id"
        ))?;
        statement
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
            .collect::<std::result::Result<_, _>>()?
    } else {
        touched
            .iter()
            .filter(|(_, kind)| is_item_kind(kind))
            .cloned()
            .collect()
    };
    let touched_ids: std::collections::HashSet<&str> =
        touched.iter().map(|(id, _)| id.as_str()).collect();
    for (id, kind) in &items {
        let doc = replay_doc(tx, id)?;
        index_taggings(tx, &index, id, kind, &doc)?;
        if touched_ids.contains(id.as_str()) {
            index_doc(tx, id, kind, doc)?;
        }
    }
    // Boards with an op log (born there, or migrated and keeping a docs row the queries above
    // skip) take their placements and taggings from their records.
    op_boards::index_op_boards(tx, &index, (from, latest), tags_changed)?;
    set_meta(tx, INDEXED_SEQ_KEY, &latest.to_string())?;
    Ok(())
}

/// Recomputes one item's taggings from its `tag_ids`, resolved through merges.
fn index_taggings(
    tx: &Transaction<'_>,
    index: &TagIndex,
    id: &str,
    kind: &str,
    doc: &AutoCommit,
) -> Result<()> {
    tx.execute("DELETE FROM taggings WHERE target_id = ?1", [id])?;
    for tag_id in tags::read_item_tag_ids(doc) {
        if let Some(resolved) = index.resolve(&tag_id) {
            tx.execute(
                "INSERT OR IGNORE INTO taggings (target_id, target_kind, tag_id) VALUES (?1, ?2, ?3)",
                params![id, kind, resolved],
            )?;
        }
    }
    Ok(())
}

/// Recomputes a touched item's own rows: placements for a board, library and search for content.
fn index_doc(tx: &Transaction<'_>, id: &str, kind: &str, doc: AutoCommit) -> Result<()> {
    if kind == "board" {
        index_board(tx, id, doc)
    } else {
        index_content(tx, id, doc)
    }
}

/// Rebuilds from scratch when the index version differs or a derived table is missing.
fn ensure_schema(tx: &Transaction<'_>) -> Result<()> {
    let version = meta(tx, INDEX_VERSION_KEY)?.and_then(|value| value.parse::<i64>().ok());
    if version != Some(INDEX_VERSION) || !derived_tables_exist(tx)? {
        reset(tx)?;
    }
    Ok(())
}

fn derived_tables_exist(tx: &Transaction<'_>) -> Result<bool> {
    for table in DERIVED_TABLES {
        let found: bool = tx.query_row(
            "SELECT EXISTS (SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1)",
            [table],
            |row| row.get(0),
        )?;
        if !found {
            return Ok(false);
        }
    }
    Ok(true)
}

/// Drops and recreates every derived table, and sets the watermark to 0 under the current version.
fn reset(tx: &Transaction<'_>) -> Result<()> {
    for table in DERIVED_TABLES {
        tx.execute(&format!("DROP TABLE IF EXISTS {table}"), [])?;
    }
    tx.execute_batch(DERIVED_SCHEMA)?;
    set_meta(tx, INDEX_VERSION_KEY, &INDEX_VERSION.to_string())?;
    set_meta(tx, INDEXED_SEQ_KEY, "0")
}

fn indexed_seq(tx: &Transaction<'_>) -> Result<i64> {
    Ok(meta(tx, INDEXED_SEQ_KEY)?
        .and_then(|value| value.parse().ok())
        .unwrap_or(0))
}

pub(crate) fn meta(conn: &Connection, key: &str) -> Result<Option<String>> {
    Ok(conn
        .query_row("SELECT value FROM meta WHERE key = ?1", [key], |row| {
            row.get(0)
        })
        .optional()?)
}

pub(crate) fn set_meta(conn: &Connection, key: &str, value: &str) -> Result<()> {
    conn.execute(
        "INSERT INTO meta (key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )?;
    Ok(())
}
