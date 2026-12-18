//! Members: notes that belong to a diagram. A member has a type of its notation, a fixed width, and a
//! place relative to its frame. Entering and leaving the frame, and growing the frame, live here.

use morgan_protocol::{
    Address, Author, Diagram, EdgeKind, Line, MemberInit, Note, Priority, Written,
};

use crate::frame::{self, FRAME_MIN_H, MEMBER_H, MEMBER_W, Rect};
use crate::items::{is_member, live_diagram, live_lines, live_members, live_note, to_value};
use crate::notes::{check_text, default_color};
use crate::writer::{Writer, finish};
use crate::{Core, CoreError, Ctx, RecordKind, RecordRef, Tx, new_id};

/// The most members a diagram holds.
pub const MAX_MEMBERS: usize = 60;

impl Core {
    /// A new member, placed at `x`, `y` of the frame, beside `near`, or at its centre.
    pub fn create_member(
        &mut self,
        ctx: &Ctx,
        diagram: &str,
        init: MemberInit,
    ) -> Result<Written<Note>, CoreError> {
        let at = self.now();
        let right = self.right(ctx, at)?;
        let mut writer = Writer::new(self.store.begin()?, ctx, right, at, None);
        let frame = live_diagram(writer.tx.as_ref(), &ctx.workspace, diagram)?;
        let members = live_members(writer.tx.as_ref(), &ctx.workspace, diagram)?;
        let note = add_member(&mut writer, &frame, &members, &init, &ctx.author)?;
        fit_frame(&mut writer, diagram)?;
        let change = finish(self.events.as_ref(), &mut self.leases, writer)?;
        let value = self.reread_note(&ctx.workspace, &note.id)?;
        Ok(Written { value, change })
    }

    /// A loose note joins the diagram as a member of `node_type`. It keeps its place in the frame.
    pub fn enter_diagram(
        &mut self,
        ctx: &Ctx,
        note: &str,
        diagram: &str,
        node_type: &str,
    ) -> Result<Written<Note>, CoreError> {
        let at = self.now();
        let right = self.right(ctx, at)?;
        let mut writer = Writer::new(self.store.begin()?, ctx, right, at, None);
        let ws = ctx.workspace.clone();
        let frame = live_diagram(writer.tx.as_ref(), &ws, diagram)?;
        let old = live_note(writer.tx.as_ref(), &ws, note)?;
        if old.diagram.is_some() {
            return Err(CoreError::invalid(
                "A nota já é membro de um diagrama; tire-a dele antes",
            ));
        }
        if old.board_id != frame.board_id {
            return Err(CoreError::invalid("A nota está em outro quadro"));
        }
        check_node_type(&frame, node_type)?;
        let members = live_members(writer.tx.as_ref(), &ws, diagram)?;
        check_room(&members)?;
        let new = entering(&old, &frame, node_type);
        writer.update(
            RecordRef {
                kind: RecordKind::Note,
                id: note,
                board: &old.board_id,
            },
            &to_value(&old),
            &to_value(&new),
        )?;
        retype_lines(&mut writer, &old.board_id, note)?;
        fit_frame(&mut writer, diagram)?;
        let change = finish(self.events.as_ref(), &mut self.leases, writer)?;
        let value = self.reread_note(&ws, note)?;
        Ok(Written { value, change })
    }

    /// A member leaves the diagram and becomes a loose note where it is; its typed connections
    /// become common lines. Undo brings all of it back.
    pub fn leave_diagram(&mut self, ctx: &Ctx, note: &str) -> Result<Written<Note>, CoreError> {
        let at = self.now();
        let right = self.right(ctx, at)?;
        let mut writer = Writer::new(self.store.begin()?, ctx, right, at, None);
        let ws = ctx.workspace.clone();
        let old = live_note(writer.tx.as_ref(), &ws, note)?;
        let Some(diagram) = old.diagram.clone() else {
            return Err(CoreError::invalid("A nota não é membro de nenhum diagrama"));
        };
        let frame = live_diagram(writer.tx.as_ref(), &ws, &diagram)?;
        leave(&mut writer, &old, &frame)?;
        let change = finish(self.events.as_ref(), &mut self.leases, writer)?;
        let value = self.reread_note(&ws, note)?;
        Ok(Written { value, change })
    }

    pub(crate) fn reread_note(&mut self, ws: &str, id: &str) -> Result<Note, CoreError> {
        let tx = self.store.begin()?;
        live_note(tx.as_ref(), ws, id)
    }
}

/// Adds a member to `frame` and returns it. `members` are the live members now; the caller checks
/// the room and the fit of the frame.
pub(crate) fn add_member(
    writer: &mut Writer<'_>,
    frame: &Diagram,
    members: &[Note],
    init: &MemberInit,
    author: &Author,
) -> Result<Note, CoreError> {
    check_text(&init.text)?;
    check_node_type(frame, &init.node_type)?;
    check_room(members)?;
    let start = placement(frame, members, init)?;
    let taken: Vec<Rect> = members.iter().map(rect_of).collect();
    let (x, y) = frame::free_place(start, &taken);
    let id = new_id();
    let top = members.iter().map(|member| member.z).fold(0.0, f64::max);
    let note = Note {
        address: Address::note(&id),
        id: id.clone(),
        board_id: frame.board_id.clone(),
        text: init.text.clone(),
        color: default_color(author),
        author: author.clone(),
        addenda: Vec::new(),
        x,
        y,
        w: MEMBER_W,
        h: MEMBER_H,
        z: top + 1.0,
        column: None,
        order: None,
        origin_board_id: None,
        diagram: Some(frame.id.clone()),
        node_type: Some(init.node_type.clone()),
        own_color: init.own_color,
        priority: Priority::Normal,
        created_at: Some(writer.at),
        column_at: None,
        archived_at: None,
    };
    writer.create(
        RecordRef {
            kind: RecordKind::Note,
            id: &id,
            board: &frame.board_id,
        },
        &to_value(&note),
    )?;
    Ok(note)
}

/// Where a new member starts looking for a free place: its own coordinates, beside the member it is
/// linked to, or the centre of the frame.
fn placement(
    frame: &Diagram,
    members: &[Note],
    init: &MemberInit,
) -> Result<(f64, f64), CoreError> {
    if let (Some(x), Some(y)) = (init.x, init.y) {
        return Ok((x, y));
    }
    let Some(near) = &init.near else {
        return Ok(((frame.w - MEMBER_W) / 2.0, (frame.h - MEMBER_H) / 2.0));
    };
    members
        .iter()
        .find(|member| &member.id == near)
        .map(|anchor| (anchor.x, anchor.y))
        .ok_or_else(|| {
            CoreError::invalid("O membro perto do qual pôr o novo não está neste diagrama")
        })
}

pub(crate) fn rect_of(note: &Note) -> Rect {
    Rect {
        x: note.x,
        y: note.y,
        w: note.w,
        h: note.h,
    }
}

/// The room a diagram has for one more member.
pub(crate) fn check_room(members: &[Note]) -> Result<(), CoreError> {
    if members.len() >= MAX_MEMBERS {
        return Err(CoreError::invalid(format!(
            "O diagrama já tem {MAX_MEMBERS} membros, o máximo; tire um antes de pôr outro"
        )));
    }
    Ok(())
}

/// Refuses a type the diagram's notation does not have.
pub(crate) fn check_node_type(frame: &Diagram, node_type: &str) -> Result<(), CoreError> {
    if frame
        .notation
        .node_types
        .iter()
        .any(|known| known.id == node_type)
    {
        return Ok(());
    }
    Err(CoreError::invalid(format!(
        "O diagrama não tem o tipo {node_type}"
    )))
}

/// The note as a member of `frame`, of `node_type`, at its place in the frame.
fn entering(note: &Note, frame: &Diagram, node_type: &str) -> Note {
    Note {
        diagram: Some(frame.id.clone()),
        node_type: Some(node_type.to_owned()),
        own_color: None,
        w: MEMBER_W,
        h: MEMBER_H,
        x: note.x - frame.x,
        y: note.y - frame.y,
        ..note.clone()
    }
}

/// The member as a loose note, where it stands on the board.
fn leaving(member: &Note, frame: &Diagram) -> Note {
    Note {
        diagram: None,
        node_type: None,
        own_color: None,
        x: frame.x + member.x,
        y: frame.y + member.y,
        ..member.clone()
    }
}

/// Takes a member out of its frame, as one step of a change: the note and the lines that touch it.
pub(crate) fn leave(
    writer: &mut Writer<'_>,
    member: &Note,
    frame: &Diagram,
) -> Result<(), CoreError> {
    let new = leaving(member, frame);
    writer.update(
        RecordRef {
            kind: RecordKind::Note,
            id: &member.id,
            board: &member.board_id,
        },
        &to_value(member),
        &to_value(&new),
    )?;
    retype_lines(writer, &member.board_id, &member.id)
}

/// Puts the lines that touch `note` in order after its membership changed. A typed connection
/// becomes a common line. An annotation stays one only while it still links a member to a loose
/// note; otherwise it is a common line. Common lines keep what they are.
pub(crate) fn retype_lines(
    writer: &mut Writer<'_>,
    board: &str,
    note: &str,
) -> Result<(), CoreError> {
    let ws = writer.ws.clone();
    let touching: Vec<Line> = live_lines(writer.tx.as_ref(), &ws, board)?
        .into_iter()
        .filter(|line| line.from == note || line.to == note)
        .collect();
    for line in touching {
        let new = retyped(writer.tx.as_ref(), &ws, &line)?;
        if new != line {
            writer.update(
                RecordRef {
                    kind: RecordKind::Line,
                    id: &line.id,
                    board,
                },
                &to_value(&line),
                &to_value(&new),
            )?;
        }
    }
    Ok(())
}

fn retyped(tx: &dyn Tx, ws: &str, line: &Line) -> Result<Line, CoreError> {
    let mut new = line.clone();
    match line.edge {
        EdgeKind::Typed => {
            new.edge = EdgeKind::Common;
            new.diagram = None;
            new.edge_type = None;
            new.arrow = None;
            new.label = None;
        }
        EdgeKind::Annotation => {
            let linked_members = is_member(tx, ws, &line.from)? == is_member(tx, ws, &line.to)?;
            if linked_members {
                new.edge = EdgeKind::Common;
            }
        }
        EdgeKind::Common => {}
    }
    Ok(new)
}

/// Grows the frame so that every member keeps its margin, and moves the members with it when the
/// frame grows to the left or above. A frame never shrinks.
pub(crate) fn fit_frame(writer: &mut Writer<'_>, diagram: &str) -> Result<(), CoreError> {
    let ws = writer.ws.clone();
    let frame = live_diagram(writer.tx.as_ref(), &ws, diagram)?;
    let members = live_members(writer.tx.as_ref(), &ws, diagram)?;
    let rects: Vec<Rect> = members.iter().map(rect_of).collect();
    let Some(fit) = frame::fit(frame.w, frame.h, &rects) else {
        return Ok(());
    };
    if fit.dx == 0.0 && fit.dy == 0.0 && fit.w == frame.w && fit.h == frame.h {
        return Ok(());
    }
    let grown = Diagram {
        x: frame.x - fit.dx,
        y: frame.y - fit.dy,
        w: fit.w,
        h: fit.h.max(FRAME_MIN_H),
        ..frame.clone()
    };
    writer.update(
        RecordRef {
            kind: RecordKind::Diagram,
            id: &frame.id,
            board: &frame.board_id,
        },
        &to_value(&frame),
        &to_value(&grown),
    )?;
    for member in &members {
        let moved = Note {
            x: member.x + fit.dx,
            y: member.y + fit.dy,
            ..member.clone()
        };
        writer.update(
            RecordRef {
                kind: RecordKind::Note,
                id: &member.id,
                board: &frame.board_id,
            },
            &to_value(member),
            &to_value(&moved),
        )?;
    }
    Ok(())
}
