//! Reads from the op log: the ops after a cursor (polling) and a board's records with the content
//! docs its nodes point at (opening a board).

use std::collections::BTreeMap;

use rusqlite::{Connection, Row, params};
use serde_json::{Map, Value};

use super::placements::placed_content;
use super::{BoardOp, BoardRecords, sequence, snapshot};
use crate::{Error, Result, Store, replay_doc};

/// The ops of `board_id` with `from < seq <= to`, in seq order.
pub(crate) fn ops_between(
    conn: &Connection,
    board_id: &str,
    from: i64,
    to: i64,
) -> Result<Vec<BoardOp>> {
    let mut statement = conn.prepare_cached(
        "SELECT seq, record_id, record_type, \"set\", prev, batch_id, actor, message, ts
         FROM board_ops WHERE board_id = ?1 AND seq > ?2 AND seq <= ?3 ORDER BY seq",
    )?;
    let mut rows = statement.query(params![board_id, from, to])?;
    let mut ops = Vec::new();
    while let Some(row) = rows.next()? {
        ops.push(op_from_row(row, 0)?);
    }
    Ok(ops)
}

/// One `board_ops` row read as `seq, record_id, record_type, set, prev, batch_id, actor, message,
/// ts`, starting at column `first`.
pub(crate) fn op_from_row(row: &Row<'_>, first: usize) -> Result<BoardOp> {
    Ok(BoardOp {
        seq: row.get(first)?,
        record_id: row.get(first + 1)?,
        record_type: row.get(first + 2)?,
        set: parse_map(&row.get::<_, String>(first + 3)?)?,
        prev: parse_map(&row.get::<_, String>(first + 4)?)?,
        batch_id: row.get(first + 5)?,
        actor: row.get(first + 6)?,
        message: row.get(first + 7)?,
        ts: row.get(first + 8)?,
    })
}

fn parse_map(text: &str) -> Result<Map<String, Value>> {
    serde_json::from_str(text).map_err(|error| Error::MalformedDoc(error.to_string()))
}

impl Store {
    /// The board's ops after `cursor`, in seq order (history, tests, and polls without a replica).
    pub fn board_ops_since(&self, board_id: &str, cursor: i64) -> Result<Vec<BoardOp>> {
        ops_between(&self.conn, board_id, cursor, i64::MAX)
    }

    /// Loads a board's records as of `at_seq` (the latest state when `None`), with the content
    /// docs its document and post-it nodes point at. `cursor` is the store's latest `seq`, read in
    /// the same transaction as the records, so a poll from it sees every later op.
    pub fn open_board_records(&self, board_id: &str, at_seq: Option<i64>) -> Result<BoardRecords> {
        let _span = tracing::info_span!("core.open_board_records", board_id).entered();
        let tx = self.conn.unchecked_transaction()?;
        let cursor = sequence::latest_seq(&tx)?;
        let has_ops: bool = tx.query_row(
            "SELECT EXISTS (SELECT 1 FROM board_ops WHERE board_id = ?1)",
            [board_id],
            |row| row.get(0),
        )?;
        if !has_ops {
            return Err(Error::DocMissing(board_id.to_owned()));
        }
        let loaded = snapshot::load(&tx, board_id, at_seq, true)?;
        let mut contents = BTreeMap::new();
        for record in loaded.state.values() {
            let Some(content_id) = placed_content(record) else {
                continue;
            };
            let kind = record
                .get("kind")
                .and_then(Value::as_str)
                .unwrap_or_default();
            if !crate::components::has_content_doc(kind) || contents.contains_key(content_id) {
                continue;
            }
            let mut doc = replay_doc(&tx, content_id)?;
            contents.insert(content_id.to_owned(), doc.save());
        }
        Ok(BoardRecords {
            board_id: board_id.to_owned(),
            records: loaded.state,
            contents,
            cursor,
        })
    }

    /// The records of `board_id` as of `at` (or the latest), replayed from snapshots or from seq 0.
    #[cfg(test)]
    pub(crate) fn board_state(
        &self,
        board_id: &str,
        at: Option<i64>,
        use_snapshots: bool,
    ) -> Result<super::resolve::State> {
        Ok(snapshot::load(&self.conn, board_id, at, use_snapshots)?.state)
    }
}
