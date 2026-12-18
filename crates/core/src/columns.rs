//! Kanban columns: adding, changing, moving and removing them. `maybe` and `done` stay on every
//! kanban; the person can rename, recolor and move them.

use morgan_protocol::{Board, Column, ColumnPatch, Layout, Note, Written};

use crate::cards::{column_of, note_ref};
use crate::items::{live_board, live_notes, stored_board, to_value};
use crate::order::between;
use crate::writer::{Writer, finish};
use crate::{Core, CoreError, Ctx, RecordKind, RecordRef};

const NAME_MAX: usize = 40;
const COLUMNS_MAX: usize = 20;
const LIMIT_MAX: u32 = 999;

impl Core {
    /// A new column named `name`, at `index` among the columns (the end when absent).
    pub fn add_column(
        &mut self,
        ctx: &Ctx,
        id: &str,
        name: &str,
        index: Option<u32>,
    ) -> Result<Written<Board>, CoreError> {
        let name = clean_name(name)?;
        self.change_board(ctx, id, |board| {
            if board.columns.len() >= COLUMNS_MAX {
                return Err(CoreError::invalid(format!(
                    "Um kanban tem no máximo {COLUMNS_MAX} colunas"
                )));
            }
            let column = Column::new(fresh_id(board, &name), name);
            let index = index.map_or(board.columns.len(), |index| index as usize);
            board.columns.insert(index.min(board.columns.len()), column);
            Ok(())
        })
    }

    pub fn update_column(
        &mut self,
        ctx: &Ctx,
        id: &str,
        column: &str,
        patch: ColumnPatch,
    ) -> Result<Written<Board>, CoreError> {
        let name = patch.name.as_deref().map(clean_name).transpose()?;
        if let Some(Some(limit)) = patch.limit
            && !(1..=LIMIT_MAX).contains(&limit)
        {
            return Err(CoreError::invalid(format!(
                "O limite de uma coluna vai de 1 a {LIMIT_MAX}"
            )));
        }
        self.change_board(ctx, id, |board| {
            let at = position(board, column)?;
            let found = &mut board.columns[at];
            found.name = name.unwrap_or_else(|| found.name.clone());
            found.color = patch.color.unwrap_or(found.color);
            found.collapsed = patch.collapsed.unwrap_or(found.collapsed);
            found.limit = patch.limit.unwrap_or(found.limit);
            Ok(())
        })
    }

    /// Puts a column at `index` among the board's columns.
    pub fn move_column(
        &mut self,
        ctx: &Ctx,
        id: &str,
        column: &str,
        index: u32,
    ) -> Result<Written<Board>, CoreError> {
        self.change_board(ctx, id, |board| {
            let at = position(board, column)?;
            let moved = board.columns.remove(at);
            let index = (index as usize).min(board.columns.len());
            board.columns.insert(index, moved);
            Ok(())
        })
    }

    /// Removes a column and sends its cards, in their order, to the bottom of `to` (`maybe` when
    /// absent), in one change.
    pub fn remove_column(
        &mut self,
        ctx: &Ctx,
        id: &str,
        column: &str,
        to: Option<&str>,
    ) -> Result<Written<Board>, CoreError> {
        let at = self.now();
        let right = self.right(ctx, at)?;
        let mut writer = Writer::new(self.store.begin()?, ctx, right, at, None);
        let old = kanban(&writer, &ctx.workspace, id)?;
        let removed = &old.columns[position(&old, column)?];
        if removed.is_required() {
            return Err(CoreError::invalid(format!(
                "A coluna {} fica em todo kanban: dá para renomear, mudar a cor ou mover, não remover",
                removed.name
            )));
        }
        let target = column_of(&old, to)?;
        if target == removed.id {
            return Err(CoreError::invalid(
                "Os cartões vão para outra coluna, não para a que sai",
            ));
        }
        let notes = live_notes(writer.tx.as_ref(), &ctx.workspace, id)?;
        for card in rehomed(&notes, &removed.id, &target, at) {
            let old_card = notes.iter().find(|note| note.id == card.id);
            let old_card = old_card.map(to_value).unwrap_or_default();
            writer.update(note_ref(&card), &old_card, &to_value(&card))?;
        }
        let mut new = old.clone();
        new.columns.retain(|known| known.id != removed.id);
        writer.update(board_ref(id), &stored_board(&old), &stored_board(&new))?;
        let change = finish(self.events.as_ref(), &mut self.leases, writer)?;
        Ok(Written { value: new, change })
    }

    /// Writes one change to a kanban's columns.
    fn change_board(
        &mut self,
        ctx: &Ctx,
        id: &str,
        change: impl FnOnce(&mut Board) -> Result<(), CoreError>,
    ) -> Result<Written<Board>, CoreError> {
        let at = self.now();
        let right = self.right(ctx, at)?;
        let mut writer = Writer::new(self.store.begin()?, ctx, right, at, None);
        let old = kanban(&writer, &ctx.workspace, id)?;
        let mut new = old.clone();
        change(&mut new)?;
        writer.update(board_ref(id), &stored_board(&old), &stored_board(&new))?;
        let change = finish(self.events.as_ref(), &mut self.leases, writer)?;
        Ok(Written { value: new, change })
    }
}

/// The cards of `from`, in their order, moved to the bottom of `to`.
fn rehomed(notes: &[Note], from: &str, to: &str, at: i64) -> Vec<Note> {
    let mut last = notes
        .iter()
        .filter(|note| note.column.as_deref() == Some(to))
        .filter_map(|note| note.order.clone())
        .max();
    let mut moving: Vec<&Note> = notes
        .iter()
        .filter(|note| note.column.as_deref() == Some(from))
        .collect();
    moving.sort_by(|a, b| a.order.cmp(&b.order));
    moving
        .into_iter()
        .map(|note| {
            let order = between(last.as_deref(), None);
            last = Some(order.clone());
            Note {
                column: Some(to.to_owned()),
                order: Some(order),
                column_at: Some(at),
                ..note.clone()
            }
        })
        .collect()
}

fn kanban(writer: &Writer<'_>, ws: &str, id: &str) -> Result<Board, CoreError> {
    let board = live_board(writer.tx.as_ref(), ws, id)?;
    if board.layout != Layout::Taskboard {
        return Err(CoreError::invalid("Só um kanban tem colunas"));
    }
    Ok(board)
}

fn position(board: &Board, column: &str) -> Result<usize, CoreError> {
    board
        .columns
        .iter()
        .position(|known| known.id == column)
        .ok_or_else(|| CoreError::invalid(format!("O quadro não tem a coluna {column}")))
}

fn clean_name(name: &str) -> Result<String, CoreError> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > NAME_MAX {
        return Err(CoreError::invalid(format!(
            "O nome de uma coluna tem de 1 a {NAME_MAX} caracteres"
        )));
    }
    Ok(name.to_owned())
}

/// An id for a new column from its name: lowercase letters, digits and hyphens, not taken yet.
fn fresh_id(board: &Board, name: &str) -> String {
    let words: Vec<String> = name
        .to_lowercase()
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|word| !word.is_empty())
        .map(str::to_owned)
        .collect();
    let base = if words.is_empty() {
        "column".to_owned()
    } else {
        words.join("-")
    };
    let taken = |id: &str| board.columns.iter().any(|known| known.id == id);
    (1..)
        .map(|n| {
            if n == 1 {
                base.clone()
            } else {
                format!("{base}-{n}")
            }
        })
        .find(|id| !taken(id))
        .unwrap_or(base)
}

fn board_ref(id: &str) -> RecordRef<'_> {
    RecordRef {
        kind: RecordKind::Board,
        id,
        board: id,
    }
}
