//! Undo and Revert: a new change that restores what an earlier one set, field by field, unless
//! someone wrote the field since.

use std::collections::BTreeSet;

use morgan_protocol::{Address, Revert, Written};

use crate::writer::{Writer, finish};
use crate::{Core, CoreError, Ctx, Op, RecordRef, Tx};

impl Core {
    pub fn undo(&mut self, ctx: &Ctx, change: &str) -> Result<Written<Revert>, CoreError> {
        let at = self.now();
        let mut writer = Writer::new(self.store.begin()?, ctx, at, Some(change.to_owned()));
        let ws = ctx.workspace.clone();
        writer
            .tx
            .change(&ws, change)?
            .ok_or_else(|| CoreError::not_found(Address::change(change)))?;
        let ops = writer.tx.ops(&ws, change)?;
        let mut boards = BTreeSet::new();
        let mut skipped = BTreeSet::new();
        for op in ops.iter().rev() {
            match restore(&mut writer, &ws, op)? {
                true => boards.insert(op.board.clone()),
                false => skipped.insert(address(op)),
            };
        }
        let change = finish(self.events.as_ref(), writer)?;
        let value = Revert {
            boards: boards.into_iter().collect(),
            skipped: skipped.into_iter().collect(),
        };
        Ok(Written { value, change })
    }
}

fn address(op: &Op) -> String {
    format!("morgan://{}/{}", op.kind.as_str(), op.id)
}

/// Restores one op. False when a later change wrote the field, or there is nothing to restore.
fn restore(writer: &mut Writer<'_>, ws: &str, op: &Op) -> Result<bool, CoreError> {
    let Some(current) = writer.tx.record(ws, op.kind, &op.id)? else {
        return Ok(false);
    };
    let mut next = current.clone();
    if op.field.is_empty() {
        // Undoing a creation archives what was created.
        if !current["archivedAt"].is_null() {
            return Ok(false);
        }
        next["archivedAt"] = writer.at.into();
    } else {
        if written_since(writer.tx.as_ref(), ws, op)? {
            return Ok(false);
        }
        next[op.field.as_str()] = op.prev.clone();
    }
    if next == current {
        return Ok(true);
    }
    let record = RecordRef {
        kind: op.kind,
        id: &op.id,
        board: &op.board,
    };
    writer.update(record, &current, &next)?;
    Ok(true)
}

fn written_since(tx: &dyn Tx, ws: &str, op: &Op) -> Result<bool, CoreError> {
    let last = tx.last_op(ws, op.kind, &op.id, &op.field)?;
    Ok(last.is_some_and(|last| last.seq > op.seq))
}
