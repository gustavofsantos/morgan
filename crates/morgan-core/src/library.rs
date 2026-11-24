//! The library: every doc and post-it, where each one is placed, and full-text search over them.
//!
//! `library`, `placements` and `search` are derived tables (see `indexer`). The indexer calls
//! `index_content` and `index_board` for each doc the log touched; the queries here catch up first,
//! so a write from the app or `morgan mcp` is visible to the other process.

use automerge::AutoCommit;
use rusqlite::{OptionalExtension, Transaction, params};
use serde::Serialize;

use crate::board::{Board, Content, NodeKind, TrackedDoc};
use crate::{Result, Store};

/// A doc or post-it as the library lists it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct LibraryItem {
    pub content_id: String,
    /// `doc` or `postit`.
    pub kind: String,
    pub title: String,
    /// Timestamp of the last change, in ms since the Unix epoch (0 if none).
    pub updated_at: i64,
    /// ms since the Unix epoch; `None` while active.
    pub archived_at: Option<i64>,
}

/// One active node that points at a content doc.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Placement {
    pub board_id: String,
    pub node_id: String,
}

/// The number of distinct boards a doc or post-it sits on.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct BoardCount {
    pub content_id: String,
    pub boards: i64,
}

const ITEM_COLUMNS: &str = "l.content_id, l.kind, l.title, l.updated_at, l.archived_at";

fn read_item(row: &rusqlite::Row<'_>) -> rusqlite::Result<LibraryItem> {
    Ok(LibraryItem {
        content_id: row.get(0)?,
        kind: row.get(1)?,
        title: row.get(2)?,
        updated_at: row.get(3)?,
        archived_at: row.get(4)?,
    })
}

impl Store {
    /// Every doc and post-it, archived ones included, most recently changed first.
    pub fn library(&mut self) -> Result<Vec<LibraryItem>> {
        self.catch_up_index()?;
        let mut statement = self.conn.prepare(&format!(
            "SELECT {ITEM_COLUMNS} FROM library l ORDER BY l.updated_at DESC, l.content_id"
        ))?;
        let items = statement
            .query_map([], read_item)?
            .collect::<std::result::Result<_, _>>()?;
        Ok(items)
    }

    /// Docs and post-its whose title or body match every word of `query`, best match first.
    /// Each word matches as a prefix (`ship` finds `shipment`), ignoring case and accents. Query
    /// syntax is not interpreted: quotes, `-`, `:` and `AND` are plain text. A query with no
    /// words matches nothing.
    pub fn search(&mut self, query: &str, limit: usize) -> Result<Vec<LibraryItem>> {
        self.catch_up_index()?;
        let Some(fts_query) = fts_query(query) else {
            return Ok(Vec::new());
        };
        let _span = tracing::debug_span!("library.search").entered();
        let mut statement = self.conn.prepare_cached(&format!(
            "SELECT {ITEM_COLUMNS} FROM search s JOIN library l ON l.rowid = s.rowid
             WHERE search MATCH ?1
             ORDER BY bm25(search, 4.0, 1.0), l.updated_at DESC
             LIMIT ?2"
        ))?;
        let items = statement
            .query_map(params![fts_query, limit as i64], read_item)?
            .collect::<std::result::Result<_, _>>()?;
        Ok(items)
    }

    /// How many distinct boards each placed doc or post-it sits on, by content id. Content on no
    /// board is left out. Archived boards count, as in `placements`.
    pub fn board_counts(&mut self) -> Result<Vec<BoardCount>> {
        self.catch_up_index()?;
        let mut statement = self.conn.prepare_cached(
            "SELECT content_id, COUNT(DISTINCT board_id) FROM placements
             GROUP BY content_id ORDER BY content_id",
        )?;
        let counts = statement
            .query_map([], |row| {
                Ok(BoardCount {
                    content_id: row.get(0)?,
                    boards: row.get(1)?,
                })
            })?
            .collect::<std::result::Result<_, _>>()?;
        Ok(counts)
    }

    /// The active nodes that point at `content_id`, on any board, ordered by board then node.
    pub fn placements_of(&mut self, content_id: &str) -> Result<Vec<Placement>> {
        self.catch_up_index()?;
        let mut statement = self.conn.prepare_cached(
            "SELECT board_id, node_id FROM placements WHERE content_id = ?1
             ORDER BY board_id, node_id",
        )?;
        let placements = statement
            .query_map([content_id], |row| {
                Ok(Placement {
                    board_id: row.get(0)?,
                    node_id: row.get(1)?,
                })
            })?
            .collect::<std::result::Result<_, _>>()?;
        Ok(placements)
    }
}

/// Turns free text into an FTS5 query: each whitespace-separated word becomes a quoted prefix
/// term, so no input can be read as FTS5 syntax. `None` when there are no words.
pub(crate) fn fts_query(query: &str) -> Option<String> {
    let terms: Vec<String> = query
        .split_whitespace()
        .map(|word| format!("\"{}\"*", word.replace('"', "\"\"")))
        .collect();
    (!terms.is_empty()).then(|| terms.join(" "))
}

/// Recomputes a content doc's `library` and `search` rows from its replayed doc.
/// A doc with no known kind gets no rows.
pub(crate) fn index_content(tx: &Transaction<'_>, id: &str, mut doc: AutoCommit) -> Result<()> {
    let updated_at = doc
        .get_changes_meta(&[])
        .iter()
        .map(|change| change.timestamp)
        .max()
        .unwrap_or(0);
    let content = Content {
        tracked: TrackedDoc::loaded(id.to_owned(), doc),
    };
    let rowid: Option<i64> = tx
        .query_row(
            "SELECT rowid FROM library WHERE content_id = ?1",
            [id],
            |row| row.get(0),
        )
        .optional()?;
    if let Some(rowid) = rowid {
        tx.execute("DELETE FROM search WHERE rowid = ?1", [rowid])?;
    }
    let Some(kind) = content.kind() else {
        tx.execute("DELETE FROM library WHERE content_id = ?1", [id])?;
        return Ok(());
    };
    let title = content.title();
    tx.execute(
        "INSERT INTO library (content_id, kind, title, updated_at, archived_at)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(content_id) DO UPDATE SET kind = excluded.kind, title = excluded.title,
           updated_at = excluded.updated_at, archived_at = excluded.archived_at",
        params![id, kind.as_str(), title, updated_at, content.archived_at()],
    )?;
    let rowid = match rowid {
        Some(rowid) => rowid,
        None => tx.last_insert_rowid(),
    };
    tx.execute(
        "INSERT INTO search (rowid, title, body) VALUES (?1, ?2, ?3)",
        params![rowid, title, body_text(&content, kind)],
    )?;
    Ok(())
}

/// The searchable text besides the title: a doc's blocks and table cells, or a post-it's text.
fn body_text(content: &Content, kind: NodeKind) -> String {
    match kind {
        NodeKind::PostIt => content.text(),
        NodeKind::Session | NodeKind::Terminal => String::new(),
        NodeKind::Todo => content
            .todo_items()
            .into_iter()
            .map(|item| item.text)
            .filter(|text| !text.is_empty())
            .collect::<Vec<_>>()
            .join("\n"),
        NodeKind::Doc => {
            let mut lines = Vec::new();
            for block in content.blocks() {
                if !block.text.is_empty() {
                    lines.push(block.text);
                }
                for row in block.rows {
                    lines.extend(
                        row.cells
                            .into_iter()
                            .map(|(_, text)| text)
                            .filter(|text| !text.is_empty()),
                    );
                }
            }
            lines.join("\n")
        }
    }
}

/// Recomputes one board's `placements` rows from its active nodes.
pub(crate) fn index_board(tx: &Transaction<'_>, id: &str, doc: AutoCommit) -> Result<()> {
    tx.execute("DELETE FROM placements WHERE board_id = ?1", [id])?;
    let board = Board {
        tracked: TrackedDoc::loaded(id.to_owned(), doc),
    };
    let mut insert = tx.prepare_cached(
        "INSERT OR IGNORE INTO placements (content_id, board_id, node_id) VALUES (?1, ?2, ?3)",
    )?;
    for node in board.nodes() {
        insert.execute(params![node.content_id, id, node.id])?;
    }
    Ok(())
}
