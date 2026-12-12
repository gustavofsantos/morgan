//! Undo and Revert: a new change that restores what an earlier one set, field by field, unless
//! someone wrote the field since.

use std::collections::BTreeSet;

use morgan_protocol::{Address, Revert, Written};

use crate::writer::{Writer, finish};
use crate::{Core, CoreError, Ctx, Op, RecordRef, Tx};

impl Core {
    pub fn undo(&mut self, ctx: &Ctx, change: &str) -> Result<Written<Revert>, CoreError> {
        self.revert(ctx, &[change.to_owned()])
    }

    /// Takes back several changes (given oldest first) as one change, newest first.
    pub fn revert(&mut self, ctx: &Ctx, changes: &[String]) -> Result<Written<Revert>, CoreError> {
        let newest = changes
            .last()
            .ok_or_else(|| CoreError::Invalid("nenhuma mudança para desfazer".into()))?;
        let at = self.now();
        let right = self.right(ctx, at)?;
        let mut writer = Writer::new(self.store.begin()?, ctx, right, at, Some(newest.clone()));
        let ws = ctx.workspace.clone();
        let mut ops = Vec::new();
        for change in changes {
            writer
                .tx
                .change(&ws, change)?
                .ok_or_else(|| CoreError::not_found(Address::change(change)))?;
            ops.extend(writer.tx.ops(&ws, change)?);
        }
        ops.sort_by_key(|op| op.seq);
        ops.dedup_by_key(|op| op.seq);
        let mut boards = BTreeSet::new();
        let mut skipped = BTreeSet::new();
        for op in ops.iter().rev() {
            match restore(&mut writer, &ws, op)? {
                Some(board) => {
                    boards.insert(op.board.clone());
                    boards.insert(board);
                }
                None => {
                    skipped.insert(address(op));
                }
            }
        }
        let change = finish(self.events.as_ref(), &mut self.leases, writer)?;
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

/// Restores one op, and gives the board the record is on after it. `None` when a later change
/// wrote the field, or there is nothing to restore.
fn restore(writer: &mut Writer<'_>, ws: &str, op: &Op) -> Result<Option<String>, CoreError> {
    let Some(current) = writer.tx.record(ws, op.kind, &op.id)? else {
        return Ok(None);
    };
    let mut next = current.clone();
    if op.field.is_empty() {
        // Undoing a creation archives what was created.
        if !current["archivedAt"].is_null() {
            return Ok(None);
        }
        next["archivedAt"] = writer.at.into();
    } else {
        if written_since(writer.tx.as_ref(), ws, op)? {
            return Ok(None);
        }
        next[op.field.as_str()] = op.prev.clone();
    }
    // A note sent to a taskboard goes back to the board its restored `boardId` names.
    let board = next
        .get("boardId")
        .and_then(|board| board.as_str())
        .unwrap_or(&op.board)
        .to_owned();
    if next != current {
        let record = RecordRef {
            kind: op.kind,
            id: &op.id,
            board: &board,
        };
        writer.update(record, &current, &next)?;
        writer.touch(&op.board);
    }
    Ok(Some(board))
}

fn written_since(tx: &dyn Tx, ws: &str, op: &Op) -> Result<bool, CoreError> {
    let last = tx.last_op(ws, op.kind, &op.id, &op.field)?;
    Ok(last.is_some_and(|last| last.seq > op.seq))
}
