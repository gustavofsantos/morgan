//! Which content a board's `node` records place on it, for the `placements` rows of op-log boards.
//!
//! Boards without an op log keep their Automerge path in `indexer`. The rule matches it: an
//! active node of a known kind (document, post-it or session) places its content on the board.

use rusqlite::{Transaction, params};
use serde_json::Value;

use super::resolve::{Record, State};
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

/// Rewrites one op-log board's `placements` rows from its records.
pub(crate) fn write_placements(tx: &Transaction<'_>, board_id: &str, state: &State) -> Result<()> {
    tx.execute("DELETE FROM placements WHERE board_id = ?1", [board_id])?;
    for (node_id, record) in state {
        if let Some(content_id) = placed_content(record) {
            tx.execute(
                "INSERT OR IGNORE INTO placements (content_id, board_id, node_id)
                 VALUES (?1, ?2, ?3)",
                params![content_id, board_id, node_id],
            )?;
        }
    }
    Ok(())
}
