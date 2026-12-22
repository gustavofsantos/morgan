//! Addenda: dated plain text added to a note after it was written. Each is its own record on the
//! note's board, so adding or removing one never touches the note and has its own Undo.

use std::collections::HashMap;

use morgan_protocol::{Addendum, Address, Author, Note, Written};

use crate::items::{all, get, live_board, live_note, to_value};
use crate::writer::{Writer, finish};
use crate::{Core, CoreError, Ctx, RecordKind, RecordRef, Tx};

const TEXT_MAX: usize = 2_000;

impl Core {
    /// Adds an addendum to a live note. An agent needs the write token of the note's board, but
    /// not the note: another agent writing the note does not block it.
    pub fn add_addendum(
        &mut self,
        ctx: &Ctx,
        note: &str,
        text: &str,
    ) -> Result<Written<Addendum>, CoreError> {
        let text = clean_text(text)?;
        let at = self.now();
        let right = self.right(ctx, at)?;
        let mut writer = Writer::new(self.store.begin()?, ctx, right, at, None);
        let found = live_note(writer.tx.as_ref(), &ctx.workspace, note)?;
        live_board(writer.tx.as_ref(), &ctx.workspace, &found.board_id)?;
        let id = crate::new_id();
        let addendum = Addendum {
            address: Address::addendum(&id),
            id: id.clone(),
            note_id: found.id.clone(),
            board_id: found.board_id.clone(),
            text,
            author: ctx.author.clone(),
            created_at: at,
            archived_at: None,
        };
        writer.create(addendum_ref(&addendum), &to_value(&addendum))?;
        let change = finish(self.events.as_ref(), &mut self.leases, writer)?;
        Ok(Written {
            value: addendum,
            change,
        })
    }

    /// Archives an addendum. The person removes any; an agent only the ones it added.
    pub fn remove_addendum(&mut self, ctx: &Ctx, id: &str) -> Result<Written<Addendum>, CoreError> {
        let at = self.now();
        let right = self.right(ctx, at)?;
        let mut writer = Writer::new(self.store.begin()?, ctx, right, at, None);
        let old = get::<Addendum>(writer.tx.as_ref(), &ctx.workspace, RecordKind::Addendum, id)?
            .filter(|addendum| addendum.archived_at.is_none())
            .ok_or_else(|| CoreError::not_found(format!("Addendum {id}")))?;
        check_author(ctx, &old)?;
        let new = Addendum {
            archived_at: Some(at),
            ..old.clone()
        };
        writer.update(addendum_ref(&new), &to_value(&old), &to_value(&new))?;
        let change = finish(self.events.as_ref(), &mut self.leases, writer)?;
        Ok(Written { value: new, change })
    }
}

fn addendum_ref(addendum: &Addendum) -> RecordRef<'_> {
    RecordRef {
        kind: RecordKind::Addendum,
        id: &addendum.id,
        board: &addendum.board_id,
    }
}

fn check_author(ctx: &Ctx, addendum: &Addendum) -> Result<(), CoreError> {
    if ctx.author == Author::Person || ctx.author == addendum.author {
        return Ok(());
    }
    let whose = match &addendum.author {
        Author::Person => "the person's".to_owned(),
        Author::Agent { name } => format!("{name}'s"),
    };
    Err(CoreError::NotAuthor(format!(
        "this addendum is {whose}; an agent only removes the addenda it added"
    )))
}

fn clean_text(text: &str) -> Result<String, CoreError> {
    let text = text.trim();
    let count = text.chars().count();
    if count == 0 || count > TEXT_MAX {
        return Err(CoreError::invalid(format!(
            "An addendum has 1 to {TEXT_MAX} characters"
        )));
    }
    Ok(text.to_owned())
}

/// The live addenda of a board, by note, oldest first.
pub(crate) fn addenda_of(
    tx: &dyn Tx,
    ws: &str,
    board: &str,
) -> Result<HashMap<String, Vec<Addendum>>, CoreError> {
    let mut by_note: HashMap<String, Vec<Addendum>> = HashMap::new();
    let found: Vec<Addendum> = all(tx, ws, RecordKind::Addendum, Some(board))?;
    for addendum in found.into_iter().filter(|a| a.archived_at.is_none()) {
        by_note
            .entry(addendum.note_id.clone())
            .or_default()
            .push(addendum);
    }
    for list in by_note.values_mut() {
        list.sort_by_key(|addendum| addendum.created_at);
    }
    Ok(by_note)
}

/// Gives each note its live addenda.
pub(crate) fn attach(
    tx: &dyn Tx,
    ws: &str,
    board: &str,
    notes: &mut [Note],
) -> Result<(), CoreError> {
    let mut by_note = addenda_of(tx, ws, board)?;
    for note in notes {
        note.addenda = by_note.remove(&note.id).unwrap_or_default();
    }
    Ok(())
}

/// The live addenda of one note, wherever it is.
pub(crate) fn of_note(tx: &dyn Tx, ws: &str, note: &Note) -> Result<Vec<Addendum>, CoreError> {
    Ok(addenda_of(tx, ws, &note.board_id)?
        .remove(&note.id)
        .unwrap_or_default())
}
