//! Restoring a board to an earlier version (#154): one new batch that sets every field that
//! changed since `at_seq` back to its value then. Nothing is rewritten or deleted, so the restore
//! shows in history and is undone like any other batch.
//!
//! - A record that existed then gets back every field that differs (`null` unsets a field added
//!   since).
//! - A record created since is archived, as revert does, never deleted.
//! - Content inside components (doc text, post-it text) lives in Automerge and is not restored.

use rusqlite::TransactionBehavior;
use serde_json::{Map, Value};

use super::history_summary::RESTORE_PREFIX;
use super::resolve::{Record, State};
use super::write::{self, Writer};
use super::{OpInput, SeqRange, sequence, snapshot};
use crate::board::{new_id, now_ms};
use crate::{Error, Result, Store};

impl Store {
    /// Restores `board_id` to how it was at `at_seq`, as one batch attributed to the current
    /// writer (the person in the app, message `restore seq:<n>`). Returns the batch's seq range,
    /// or `None` when the board already matches that version.
    pub fn restore_board_version(
        &mut self,
        board_id: &str,
        at_seq: i64,
    ) -> Result<Option<SeqRange>> {
        let _span = tracing::info_span!("core.restore_board_version", board_id, at_seq).entered();
        let tx = self
            .conn
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        if !write::has_ops(&tx, board_id)? {
            return Err(Error::DocMissing(board_id.to_owned()));
        }
        if at_seq < 1 || at_seq > sequence::latest_seq(&tx)? {
            return Err(Error::InvalidBoardEdit(format!(
                "seq {at_seq} is not in this store's history"
            )));
        }
        let then = snapshot::load(&tx, board_id, Some(at_seq), true)?.state;
        let now = snapshot::load(&tx, board_id, None, true)?.state;
        let ops = restore_ops(&then, &now, now_ms());
        if ops.is_empty() {
            return Ok(None);
        }
        let writer = Writer::current_or_person(format!("{RESTORE_PREFIX}{at_seq}"));
        let range = write::write_batch(&tx, board_id, &new_id(), &ops, &writer)?;
        tx.commit()?;
        Ok(Some(range))
    }
}

/// The ops that turn `now` back into `then`. `archived_at` stamps records created since.
pub(crate) fn restore_ops(then: &State, now: &State, archived_at: i64) -> Vec<OpInput> {
    now.iter()
        .filter_map(|(id, current)| {
            let set = match then.get(id) {
                Some(earlier) => changed_fields(earlier, current),
                None => archive(current, archived_at),
            };
            let record_type = current.get("type")?.as_str()?.to_owned();
            (!set.is_empty()).then(|| OpInput {
                record_id: id.clone(),
                record_type,
                set,
            })
        })
        .collect()
}

/// Every field whose value differs, set to its earlier value (`null` where it was absent).
fn changed_fields(earlier: &Record, current: &Record) -> Map<String, Value> {
    earlier
        .keys()
        .chain(current.keys())
        .filter(|field| field.as_str() != "type")
        .filter(|field| earlier.get(*field) != current.get(*field))
        .map(|field| {
            let value = earlier.get(field).cloned().unwrap_or(Value::Null);
            (field.clone(), value)
        })
        .collect()
}

fn archive(current: &Record, archived_at: i64) -> Map<String, Value> {
    if current.get("archived_at").is_some_and(|at| !at.is_null()) {
        return Map::new();
    }
    Map::from_iter([("archived_at".to_owned(), Value::from(archived_at))])
}
