//! Notes, lines and archiving.

use morgan_protocol::{
    Address, Author, Item, Kind, Line, Note, NoteColor, NoteInit, NotePatch, Written,
};

use crate::edge::plain_kind;
use crate::items::{live_board, live_diagram, live_note, live_notes, to_value};
use crate::member::{check_node_type, fit_frame};
use crate::writer::{Writer, finish};
use crate::{Core, CoreError, Ctx, RecordKind, RecordRef};

pub const NOTE_WIDTH: f64 = 260.0;
/// The height a note is at least drawn at; it grows with its text up to 320 px, then scrolls.
pub const NOTE_HEIGHT: f64 = 64.0;
const NOTE_MIN: f64 = 40.0;
const TEXT_MAX: usize = 20_000;

impl Core {
    pub fn create_note(
        &mut self,
        ctx: &Ctx,
        board: &str,
        init: NoteInit,
    ) -> Result<Written<Note>, CoreError> {
        check_text(&init.text)?;
        let at = self.now();
        let right = self.right(ctx, at)?;
        let mut writer = Writer::new(self.store.begin()?, ctx, right, at, None);
        let found = live_board(writer.tx.as_ref(), &ctx.workspace, board)?;
        let notes = live_notes(writer.tx.as_ref(), &ctx.workspace, board)?;
        let top = notes.iter().map(|note| note.z).fold(0.0, f64::max);
        if found.layout != morgan_protocol::Layout::Whiteboard {
            return Err(CoreError::invalid(
                "A taskboard has tasks, not notes: use create_task",
            ));
        }
        let id = crate::new_id();
        let note = Note {
            address: Address::note(&id),
            id: id.clone(),
            board_id: board.to_owned(),
            text: init.text,
            color: init.color.unwrap_or(default_color(&ctx.author)),
            author: ctx.author.clone(),
            x: finite(init.x)?,
            y: finite(init.y)?,
            w: size(init.w.unwrap_or(NOTE_WIDTH))?,
            h: size(init.h.unwrap_or(NOTE_HEIGHT))?,
            z: top + 1.0,
            diagram: None,
            node_type: None,
            own_color: None,
            created_at: Some(at),
            archived_at: None,
            addenda: Vec::new(),
        };
        writer.create(
            RecordRef {
                kind: RecordKind::Note,
                id: &id,
                board,
            },
            &to_value(&note),
        )?;
        let change = finish(self.events.as_ref(), &mut self.leases, writer)?;
        Ok(Written {
            value: note,
            change,
        })
    }

    pub fn update_note(
        &mut self,
        ctx: &Ctx,
        id: &str,
        patch: NotePatch,
    ) -> Result<Written<Note>, CoreError> {
        let at = self.now();
        let right = self.right(ctx, at)?;
        let mut writer = Writer::new(self.store.begin()?, ctx, right, at, None);
        let old = live_note(writer.tx.as_ref(), &ctx.workspace, id)?;
        let member_fields = patch.node_type.is_some() || patch.own_color.is_some();
        let new = patched(old.clone(), patch)?;
        if let Some(diagram) = &new.diagram {
            let frame = live_diagram(writer.tx.as_ref(), &ctx.workspace, diagram)?;
            if let Some(node_type) = &new.node_type {
                check_node_type(&frame, node_type)?;
            }
        } else if member_fields {
            return Err(CoreError::invalid(
                "Only a member has a type and its own color",
            ));
        }
        writer.update(
            RecordRef {
                kind: RecordKind::Note,
                id,
                board: &old.board_id,
            },
            &to_value(&old),
            &to_value(&new),
        )?;
        if let Some(diagram) = new.diagram.clone() {
            fit_frame(&mut writer, &diagram)?;
        }
        let change = finish(self.events.as_ref(), &mut self.leases, writer)?;
        let value = self.reread_note(&ctx.workspace, id)?;
        Ok(Written { value, change })
    }

    pub fn create_line(
        &mut self,
        ctx: &Ctx,
        board: &str,
        from: &str,
        to: &str,
    ) -> Result<Written<Line>, CoreError> {
        if from == to {
            return Err(CoreError::invalid("A line joins two different notes"));
        }
        let at = self.now();
        let right = self.right(ctx, at)?;
        let mut writer = Writer::new(self.store.begin()?, ctx, right, at, None);
        live_board(writer.tx.as_ref(), &ctx.workspace, board)?;
        for end in [from, to] {
            let note = live_note(writer.tx.as_ref(), &ctx.workspace, end)?;
            if note.board_id != board {
                return Err(CoreError::invalid(format!(
                    "Note {end} is on another board"
                )));
            }
        }
        let edge = plain_kind(writer.tx.as_ref(), &ctx.workspace, from, to)?;
        let id = crate::new_id();
        let line = Line {
            address: Address::line(&id),
            id: id.clone(),
            board_id: board.to_owned(),
            from: from.to_owned(),
            to: to.to_owned(),
            edge,
            diagram: None,
            edge_type: None,
            arrow: None,
            label: None,
            archived_at: None,
        };
        writer.create(
            RecordRef {
                kind: RecordKind::Line,
                id: &id,
                board,
            },
            &to_value(&line),
        )?;
        let change = finish(self.events.as_ref(), &mut self.leases, writer)?;
        Ok(Written {
            value: line,
            change,
        })
    }

    /// Archives a board, a note, a task or a line. Its address still answers; Undo restores it.
    pub fn archive(&mut self, ctx: &Ctx, uri: &str) -> Result<Written<Item>, CoreError> {
        let address: Address = uri
            .parse()
            .map_err(|error: morgan_protocol::AddressError| {
                CoreError::invalid(error.to_string())
            })?;
        if address.kind == Kind::Diagram {
            return self.archive_diagram(ctx, &address.id);
        }
        let kind = match address.kind {
            Kind::Board => RecordKind::Board,
            Kind::Note => RecordKind::Note,
            Kind::Task => RecordKind::Task,
            Kind::Line => RecordKind::Line,
            Kind::Diagram => RecordKind::Diagram,
            Kind::Addendum => {
                return Err(CoreError::invalid(
                    "An addendum is removed with note_remove_addendum, not with archive",
                ));
            }
            Kind::Comment => {
                return Err(CoreError::invalid(
                    "A comment is removed with task_comment_remove, not with archive",
                ));
            }
            Kind::Change => return Err(CoreError::invalid("A change cannot be archived")),
            Kind::Agent | Kind::Thread | Kind::Message | Kind::Request => {
                return Err(CoreError::invalid(
                    "An agent is removed with remove_agent; threads, messages and requests stay",
                ));
            }
            Kind::Project => {
                return Err(CoreError::invalid(
                    "A project is removed with archive_project",
                ));
            }
        };
        let at = self.now();
        let right = self.right(ctx, at)?;
        let mut writer = Writer::new(self.store.begin()?, ctx, right, at, None);
        let old = writer
            .tx
            .record(&ctx.workspace, kind, &address.id)?
            .filter(|value| value.get("archivedAt").is_some_and(|at| at.is_null()))
            .ok_or_else(|| CoreError::not_found(uri.to_owned()))?;
        let board = old
            .get("boardId")
            .and_then(|board| board.as_str())
            .unwrap_or(&address.id)
            .to_owned();
        let mut new = old.clone();
        new["archivedAt"] = at.into();
        writer.update(
            RecordRef {
                kind,
                id: &address.id,
                board: &board,
            },
            &old,
            &new,
        )?;
        let change = finish(self.events.as_ref(), &mut self.leases, writer)?;
        let value = self.read(ctx, uri)?;
        Ok(Written { value, change })
    }
}

pub(crate) fn default_color(author: &Author) -> NoteColor {
    match author {
        Author::Person => NoteColor::Yellow,
        Author::Agent { .. } => NoteColor::Blue,
    }
}

fn patched(mut note: Note, patch: NotePatch) -> Result<Note, CoreError> {
    if let Some(text) = patch.text {
        check_text(&text)?;
        note.text = text;
    }
    if let Some(color) = patch.color {
        note.color = color;
    }
    if let Some(node_type) = patch.node_type {
        note.node_type = Some(node_type);
    }
    if let Some(own_color) = patch.own_color {
        note.own_color = own_color;
    }
    note.x = patch.x.map(finite).transpose()?.unwrap_or(note.x);
    note.y = patch.y.map(finite).transpose()?.unwrap_or(note.y);
    note.z = patch.z.map(finite).transpose()?.unwrap_or(note.z);
    note.w = patch.w.map(size).transpose()?.unwrap_or(note.w);
    note.h = patch.h.map(size).transpose()?.unwrap_or(note.h);
    Ok(note)
}

pub(crate) fn check_text(text: &str) -> Result<(), CoreError> {
    if text.chars().count() > TEXT_MAX {
        return Err(CoreError::invalid(format!(
            "The text is longer than {TEXT_MAX} characters"
        )));
    }
    Ok(())
}

fn finite(value: f64) -> Result<f64, CoreError> {
    if value.is_finite() {
        Ok(value)
    } else {
        Err(CoreError::invalid("Invalid position"))
    }
}

fn size(value: f64) -> Result<f64, CoreError> {
    if value.is_finite() && value >= NOTE_MIN {
        Ok(value)
    } else {
        Err(CoreError::invalid(format!(
            "A note is at least {NOTE_MIN} px"
        )))
    }
}
