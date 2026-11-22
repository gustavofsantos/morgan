//! `placements` rows for boards that have an op log, derived from their `node` records.
//!
//! Boards without an op log keep their Automerge path in `indexer`. The rule matches it: an
//! active node of a known kind (document, post-it or session) places its content on the board.

use rusqlite::{Transaction, params};
use serde_json::Value;

use super::resolve::Record;
use super::snapshot;
use crate::Result;

/// The content id a record places on its board, or `None` for a record that places nothing:
/// not a node, archived, of an unknown kind, or without a content id.
pub(crate) fn placed_content(record: &Record) -> Option<&str> {
    if record.get("type").and_then(Value::as_str) != Some("node") {
        return None;
    }
    if record.get("archived_at").is_some_and(|at| !at.is_null()) {
        return None;
    }
    let kind = record.get("kind").and_then(Value::as_str)?;
    if !matches!(kind, "doc" | "postit" | "session") {
        return None;
    }
    record.get("content_id").and_then(Value::as_str)
}

/// Recomputes the `placements` rows of every op-log board with an op in `from < seq <= to`.
pub(crate) fn index_op_boards(tx: &Transaction<'_>, from: i64, to: i64) -> Result<()> {
    let boards: Vec<String> = {
        let mut statement = tx.prepare(
            "SELECT DISTINCT board_id FROM board_ops WHERE seq > ?1 AND seq <= ?2 ORDER BY board_id",
        )?;
        statement
            .query_map(params![from, to], |row| row.get(0))?
            .collect::<std::result::Result<_, _>>()?
    };
    for board_id in boards {
        tx.execute("DELETE FROM placements WHERE board_id = ?1", [&board_id])?;
        let loaded = snapshot::load(tx, &board_id, None, true)?;
        for (node_id, record) in &loaded.state {
            if let Some(content_id) = placed_content(record) {
                tx.execute(
                    "INSERT OR IGNORE INTO placements (content_id, board_id, node_id)
                     VALUES (?1, ?2, ?3)",
                    params![content_id, board_id, node_id],
                )?;
            }
        }
    }
    Ok(())
}
