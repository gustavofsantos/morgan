//! Kanbans: cards in columns, moving them, and sending a note from a whiteboard.

use morgan_protocol::{Addendum, Board, Column, Layout, Note, Written};

use crate::items::{live_board, live_lines, live_note, live_notes, to_value};
use crate::order::between;
use crate::writer::{Writer, finish};
use crate::{Core, CoreError, Ctx, RecordKind, RecordRef};

/// Where a new note goes: nowhere special on a whiteboard, the top of a column on a taskboard.
pub(crate) fn place_new(
    board: &Board,
    notes: &[Note],
    column: Option<&str>,
) -> Result<(Option<String>, Option<String>), CoreError> {
    match board.layout {
        Layout::Whiteboard if column.is_some() => Err(CoreError::invalid(
            "Só as notas de um taskboard ficam em colunas",
        )),
        Layout::Whiteboard => Ok((None, None)),
        Layout::Taskboard => {
            let column = column_of(board, column)?;
            let order = slot(notes, &column, None, 0);
            Ok((Some(column), Some(order)))
        }
    }
}

/// The column's id, checked; `maybe` when absent (the first column on a board without one).
pub(crate) fn column_of(board: &Board, column: Option<&str>) -> Result<String, CoreError> {
    let found = match column {
        Some(id) => board.columns.iter().find(|known| known.id == id),
        None => board
            .columns
            .iter()
            .find(|known| known.id == Column::MAYBE)
            .or_else(|| board.columns.first()),
    };
    found.map(|known| known.id.clone()).ok_or_else(|| {
        CoreError::invalid(format!(
            "O quadro não tem a coluna {}",
            column.unwrap_or("")
        ))
    })
}

/// An order key for position `index` among the cards of `column`, leaving `moving` out.
pub(crate) fn slot(notes: &[Note], column: &str, moving: Option<&str>, index: usize) -> String {
    let mut keys: Vec<&str> = notes
        .iter()
        .filter(|note| note.column.as_deref() == Some(column) && Some(note.id.as_str()) != moving)
        .filter_map(|note| note.order.as_deref())
        .collect();
    keys.sort_unstable();
    let index = index.min(keys.len());
    let before = index.checked_sub(1).and_then(|at| keys.get(at)).copied();
    between(before, keys.get(index).copied())
}

impl Core {
    pub fn move_note(
        &mut self,
        ctx: &Ctx,
        id: &str,
        column: &str,
        index: Option<u32>,
    ) -> Result<Written<Note>, CoreError> {
        let at = self.now();
        let right = self.right(ctx, at)?;
        let mut writer = Writer::new(self.store.begin()?, ctx, right, at, None);
        let ws = ctx.workspace.clone();
        let old = live_note(writer.tx.as_ref(), &ws, id)?;
        let board = live_board(writer.tx.as_ref(), &ws, &old.board_id)?;
        if board.layout != Layout::Taskboard {
            return Err(CoreError::invalid(
                "Só os cartões de um taskboard mudam de coluna",
            ));
        }
        let column = column_of(&board, Some(column))?;
        let notes = live_notes(writer.tx.as_ref(), &ws, &board.id)?;
        let index = index.unwrap_or(0) as usize;
        let column_at = if old.column.as_deref() == Some(column.as_str()) {
            old.column_at
        } else {
            Some(at)
        };
        let new = Note {
            order: Some(slot(&notes, &column, Some(id), index)),
            column: Some(column),
            column_at,
            ..old.clone()
        };
        writer.update(note_ref(&new), &to_value(&old), &to_value(&new))?;
        let change = finish(self.events.as_ref(), &mut self.leases, writer)?;
        Ok(Written { value: new, change })
    }

    /// Takes a note off its whiteboard and puts it at the top of the kanban's `maybe` column, in
    /// one change. Its lines are archived, since a card has none.
    pub fn send_note(&mut self, ctx: &Ctx, id: &str, to: &str) -> Result<Written<Note>, CoreError> {
        let at = self.now();
        let right = self.right(ctx, at)?.widen(to);
        let mut writer = Writer::new(self.store.begin()?, ctx, right, at, None);
        let ws = ctx.workspace.clone();
        let old = live_note(writer.tx.as_ref(), &ws, id)?;
        let from = live_board(writer.tx.as_ref(), &ws, &old.board_id)?;
        let board = live_board(writer.tx.as_ref(), &ws, to)?;
        if from.layout != Layout::Whiteboard || board.layout != Layout::Taskboard {
            return Err(CoreError::invalid(
                "Uma nota vai de um whiteboard para um taskboard",
            ));
        }
        for line in live_lines(writer.tx.as_ref(), &ws, &from.id)? {
            if line.from == id || line.to == id {
                let mut archived = line.clone();
                archived.archived_at = Some(at);
                let record = RecordRef {
                    kind: RecordKind::Line,
                    id: &line.id,
                    board: &from.id,
                };
                writer.update(record, &to_value(&line), &to_value(&archived))?;
            }
        }
        let notes = live_notes(writer.tx.as_ref(), &ws, &board.id)?;
        let (column, order) = place_new(&board, &notes, None)?;
        let top = notes.iter().map(|note| note.z).fold(0.0, f64::max);
        let new = Note {
            board_id: board.id.clone(),
            column,
            order,
            origin_board_id: Some(from.id.clone()),
            column_at: Some(at),
            z: top + 1.0,
            ..old.clone()
        };
        writer.update(note_ref(&new), &to_value(&old), &to_value(&new))?;
        for addendum in crate::addenda::of_note(writer.tx.as_ref(), &ws, &old)? {
            let moved = Addendum {
                board_id: board.id.clone(),
                ..addendum.clone()
            };
            let record = RecordRef {
                kind: RecordKind::Addendum,
                id: &addendum.id,
                board: &board.id,
            };
            writer.update(record, &to_value(&addendum), &to_value(&moved))?;
        }
        writer.touch(&from.id);
        let change = finish(self.events.as_ref(), &mut self.leases, writer)?;
        Ok(Written { value: new, change })
    }
}

pub(crate) fn note_ref(note: &Note) -> RecordRef<'_> {
    RecordRef {
        kind: RecordKind::Note,
        id: &note.id,
        board: &note.board_id,
    }
}
