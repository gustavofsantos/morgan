//! Tags of op-log boards (#177): a board keeps its `tag_ids` on its `board` record, written as an
//! ordinary op, so tagging is attributed and undoable like any other board edit.

use rusqlite::{Connection, TransactionBehavior};
use serde_json::Value;

use super::resolve::Record;
use super::write::{self, Writer};
use super::{OpInput, snapshot};
use crate::board::new_id;
use crate::tags::{TagIndex, load_index};
use crate::{Error, Result, Store};

/// The `tag_ids` of a `board` record, as stored (merges unresolved, archived tags kept).
pub(crate) fn tag_ids(record: &Record) -> Vec<String> {
    record
        .get("tag_ids")
        .and_then(Value::as_array)
        .map(|ids| {
            ids.iter()
                .filter_map(|id| id.as_str().map(str::to_owned))
                .collect()
        })
        .unwrap_or_default()
}

/// The `board` record of an op-log board, or `None` for a board with no op log.
pub(crate) fn board_record(conn: &Connection, board_id: &str) -> Result<Option<Record>> {
    if !write::has_ops(conn, board_id)? {
        return Ok(None);
    }
    let mut loaded = snapshot::load(conn, board_id, None, true)?;
    Ok(loaded.state.remove(board_id))
}

/// A board record's title, as Home and tag listings show it.
pub(crate) fn title(record: &Record) -> String {
    record
        .get("title")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned()
}

impl Store {
    /// Rewrites an op-log board's `tag_ids` with `edit`, as one batch attributed to the caller.
    /// Writes nothing when the list does not change.
    pub(crate) fn edit_op_board_tags(
        &mut self,
        board_id: &str,
        edit: impl FnOnce(&mut Vec<String>, &TagIndex) -> Result<()>,
    ) -> Result<()> {
        let tx = self
            .conn
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let record = board_record(&tx, board_id)?
            .ok_or_else(|| Error::InvalidTag(format!("{board_id} has no board record")))?;
        let current = tag_ids(&record);
        let mut next = current.clone();
        edit(&mut next, &load_index(&tx)?)?;
        if next != current {
            let op = OpInput {
                record_id: board_id.to_owned(),
                record_type: "board".to_owned(),
                set: [("tag_ids".to_owned(), Value::from(next))]
                    .into_iter()
                    .collect(),
            };
            write::write_batch(&tx, board_id, &new_id(), &[op], &Writer::current())?;
        }
        tx.commit()?;
        Ok(())
    }
}
