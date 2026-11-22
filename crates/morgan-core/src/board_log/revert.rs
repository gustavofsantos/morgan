//! Reverting an agent turn on op-log boards (#149). One new batch per board, attributed to the
//! person with message `revert session:<id> turn:<n>`, puts back the values from before the turn.
//!
//! Per field the turn changed, in this order:
//! - the field already holds its value from before the turn: nothing to do (so a second revert,
//!   whose own ops come after the turn, changes nothing);
//! - an op from outside the turn wrote the field after the turn's last op on it: the field is
//!   left as it is and reported as a conflict, like a block edited since;
//! - otherwise the value from before is put back (`null` unsets a field the turn added).
//!
//! A record the turn created is archived (never deleted); if someone else wrote to it since, it
//! stays and is reported.

use rusqlite::Transaction;
use serde_json::{Map, Value};

use super::read::ops_between;
use super::resolve::{Record, State};
use super::turns::{TurnRecord, ops_with_message, turn_records};
use super::write::{self, Writer};
use super::{BoardOp, OpInput, snapshot};
use crate::Result;
use crate::board::{new_id, now_ms};
use crate::revert::{RevertedItem, SkippedItem, TurnRevert};

const EDITED_SINCE: &str = "edited after the agent changed it";

/// Reverts every op-log board the turn (`message`) wrote to. Returns whether it wrote anything.
pub(crate) fn revert_boards(
    tx: &Transaction<'_>,
    message: &str,
    revert_message: &str,
    report: &mut TurnRevert,
) -> Result<bool> {
    let mut wrote = false;
    for (board_id, ops) in ops_with_message(tx, message)? {
        let first = ops.first().map_or(0, |op| op.seq);
        let foreign: Vec<BoardOp> = ops_between(tx, &board_id, first, i64::MAX)?
            .into_iter()
            .filter(|op| op.message.as_deref() != Some(message))
            .collect();
        let state = snapshot::load(tx, &board_id, None, true)?.state;
        let board = Board {
            id: &board_id,
            state: &state,
            foreign: &foreign,
        };
        let mut batch = Vec::new();
        for record in turn_records(&ops) {
            if let Some(op) = board.plan(&record, report) {
                batch.push(op);
            }
        }
        if !batch.is_empty() {
            let writer = Writer::person(Some(revert_message.to_owned()));
            write::write_batch(tx, &board_id, &new_id(), &batch, &writer)?;
            wrote = true;
        }
    }
    Ok(wrote)
}

/// One board's current records and the ops other writers made since the turn began.
struct Board<'a> {
    id: &'a str,
    state: &'a State,
    foreign: &'a [BoardOp],
}

impl Board<'_> {
    /// The op that reverts one record, reporting what it put back and what it left.
    fn plan(&self, record: &TurnRecord, report: &mut TurnRevert) -> Option<OpInput> {
        let current = self.state.get(&record.record_id);
        let set = if record.created() {
            self.archive(record, current?, report)?
        } else {
            self.restore(record, current, report)?
        };
        report.reverted.push(RevertedItem {
            doc_id: self.id.to_owned(),
            target: target(&record.record_type),
            target_id: target_id(record),
        });
        Some(OpInput {
            record_id: record.record_id.clone(),
            record_type: record.record_type.clone(),
            set,
        })
    }

    /// A record the turn created is archived, unless it already is or someone wrote to it since.
    fn archive(
        &self,
        record: &TurnRecord,
        current: &Record,
        report: &mut TurnRevert,
    ) -> Option<Map<String, Value>> {
        if current.get("archived_at").is_some_and(|at| !at.is_null()) {
            return None;
        }
        let created_at = record.fields.get("type").map_or(0, |field| field.last_seq);
        if self.written_after(record, None, created_at) {
            report
                .skipped
                .push(skipped(self.id, record, EDITED_SINCE.to_owned()));
            return None;
        }
        Some(Map::from_iter([(
            "archived_at".to_owned(),
            Value::from(now_ms()),
        )]))
    }

    /// Puts back every field the turn changed and nobody wrote since; reports the others.
    fn restore(
        &self,
        record: &TurnRecord,
        current: Option<&Record>,
        report: &mut TurnRevert,
    ) -> Option<Map<String, Value>> {
        let mut set = Map::new();
        let mut conflicts = Vec::new();
        for (field, change) in &record.fields {
            let now = current.and_then(|r| r.get(field)).unwrap_or(&Value::Null);
            if *now == change.before {
                continue;
            }
            if self.written_after(record, Some(field), change.last_seq) {
                conflicts.push(field.as_str());
            } else {
                set.insert(field.clone(), change.before.clone());
            }
        }
        if !conflicts.is_empty() {
            let reason = format!("{} {EDITED_SINCE}", conflicts.join(", "));
            report.skipped.push(skipped(self.id, record, reason));
        }
        (!set.is_empty()).then_some(set)
    }

    /// Whether another writer set `field` of the record (any field when `None`) after `seq`.
    fn written_after(&self, record: &TurnRecord, field: Option<&str>, seq: i64) -> bool {
        self.foreign.iter().any(|op| {
            op.seq > seq
                && op.record_id == record.record_id
                && field.is_none_or(|field| op.set.contains_key(field))
        })
    }
}

/// The report's target names, as the Changes tab knows them for Automerge boards.
fn target(record_type: &str) -> String {
    match record_type {
        "connector" => "connection",
        "board" => "doc",
        other => other,
    }
    .to_owned()
}

fn target_id(record: &TurnRecord) -> String {
    if record.record_type == "board" {
        String::new()
    } else {
        record.record_id.clone()
    }
}

fn skipped(board_id: &str, record: &TurnRecord, reason: String) -> SkippedItem {
    SkippedItem {
        doc_id: board_id.to_owned(),
        target: target(&record.record_type),
        target_id: target_id(record),
        reason,
    }
}
