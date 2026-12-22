//! Connections. A typed connection links two members of one diagram, with a connection type, an arrow
//! and an optional label of up to 40 characters. Every line has an explicit kind: common, typed or
//! annotation. A plain line between a member and a loose note is an annotation; it is set when the
//! line is made, never read from its shape later.

use morgan_protocol::{Address, Arrow, Diagram, EdgeKind, EdgePatch, EdgeType, Line, Written};

use crate::items::{is_member, live_diagram, live_lines, live_members, to_value};
use crate::writer::{Writer, finish};
use crate::{Core, CoreError, Ctx, RecordKind, RecordRef, Tx, new_id};

/// The most typed connections a diagram holds.
pub const MAX_EDGES: usize = 120;
/// The most characters of a connection's label.
pub const LABEL_MAX: usize = 40;

/// A new typed connection between two members of `diagram`.
#[derive(Clone, Debug, PartialEq)]
pub struct EdgeInit {
    pub diagram: String,
    pub from: String,
    pub to: String,
    pub edge_type: String,
    pub arrow: Option<Arrow>,
    pub label: Option<String>,
}

impl Core {
    pub fn create_edge(&mut self, ctx: &Ctx, init: EdgeInit) -> Result<Written<Line>, CoreError> {
        let at = self.now();
        let right = self.right(ctx, at)?;
        let mut writer = Writer::new(self.store.begin()?, ctx, right, at, None);
        let ws = ctx.workspace.clone();
        let frame = live_diagram(writer.tx.as_ref(), &ws, &init.diagram)?;
        let edge_type = find_edge_type(&frame, &init.edge_type)?;
        let line = typed_line(writer.tx.as_ref(), &ws, &frame, &init, &edge_type)?;
        writer.create(
            RecordRef {
                kind: RecordKind::Line,
                id: &line.id,
                board: &line.board_id,
            },
            &to_value(&line),
        )?;
        let change = finish(self.events.as_ref(), &mut self.leases, writer)?;
        Ok(Written {
            value: line,
            change,
        })
    }

    /// Changes a typed connection's type, arrow or label; `label: null` removes the label.
    pub fn update_edge(
        &mut self,
        ctx: &Ctx,
        edge: &str,
        patch: EdgePatch,
    ) -> Result<Written<Line>, CoreError> {
        let at = self.now();
        let right = self.right(ctx, at)?;
        let mut writer = Writer::new(self.store.begin()?, ctx, right, at, None);
        let ws = ctx.workspace.clone();
        let old = live_typed(writer.tx.as_ref(), &ws, edge)?;
        let frame = live_diagram(
            writer.tx.as_ref(),
            &ws,
            old.diagram.as_deref().unwrap_or_default(),
        )?;
        let new = patched_edge(writer.tx.as_ref(), &ws, &frame, &old, patch)?;
        writer.update(
            RecordRef {
                kind: RecordKind::Line,
                id: edge,
                board: &old.board_id,
            },
            &to_value(&old),
            &to_value(&new),
        )?;
        let change = finish(self.events.as_ref(), &mut self.leases, writer)?;
        Ok(Written { value: new, change })
    }
}

/// The connection type of `frame`'s notation named `key`: its id, or its name.
pub(crate) fn find_edge_type(frame: &Diagram, key: &str) -> Result<EdgeType, CoreError> {
    frame
        .notation
        .edge_types
        .iter()
        .find(|known| known.id == key || known.name == key)
        .cloned()
        .ok_or_else(|| CoreError::invalid(format!("The diagram has no connection type {key}")))
}

/// A live typed connection, by id.
pub(crate) fn live_typed(tx: &dyn Tx, ws: &str, id: &str) -> Result<Line, CoreError> {
    let line = crate::items::get::<Line>(tx, ws, RecordKind::Line, id)?
        .filter(|line| line.archived_at.is_none())
        .ok_or_else(|| CoreError::not_found(format!("Line {id}")))?;
    if line.edge != EdgeKind::Typed {
        return Err(CoreError::invalid(
            "Only a typed connection has a type, an arrow and a label",
        ));
    }
    Ok(line)
}

/// The connection made from `init` between two members, checked against the rules: both ends are
/// members of `frame`, they are different, the type is not already there between them, the label is
/// short, and the room for connections is not used up.
pub(crate) fn typed_line(
    tx: &dyn Tx,
    ws: &str,
    frame: &Diagram,
    init: &EdgeInit,
    edge_type: &EdgeType,
) -> Result<Line, CoreError> {
    let members = live_members(tx, ws, &frame.id)?;
    for end in [&init.from, &init.to] {
        if !members.iter().any(|member| &member.id == end) {
            return Err(CoreError::invalid(format!(
                "Note {end} is not a member of this diagram; only members can be connected"
            )));
        }
    }
    if init.from == init.to {
        return Err(CoreError::invalid(
            "A connection joins two different members",
        ));
    }
    let lines = live_lines(tx, ws, &frame.board_id)?;
    let typed: Vec<&Line> = lines
        .iter()
        .filter(|line| line.edge == EdgeKind::Typed && line.diagram.as_deref() == Some(&frame.id))
        .collect();
    if typed.len() >= MAX_EDGES {
        return Err(CoreError::invalid(format!(
            "The diagram already has {MAX_EDGES} connections, the maximum; remove one before adding another"
        )));
    }
    check_not_repeated(&typed, init, edge_type, None)?;
    let id = new_id();
    Ok(Line {
        address: Address::line(&id),
        id,
        board_id: frame.board_id.clone(),
        from: init.from.clone(),
        to: init.to.clone(),
        edge: EdgeKind::Typed,
        diagram: Some(frame.id.clone()),
        edge_type: Some(edge_type.id.clone()),
        arrow: Some(init.arrow.unwrap_or(edge_type.arrow)),
        label: clean_label(init.label.as_deref())?,
        archived_at: None,
    })
}

/// Refuses the same type between the same two members, in either direction, except `skip` (the
/// connection being changed).
fn check_not_repeated(
    typed: &[&Line],
    init: &EdgeInit,
    edge_type: &EdgeType,
    skip: Option<&str>,
) -> Result<(), CoreError> {
    let repeated = typed.iter().any(|line| {
        Some(line.id.as_str()) != skip
            && line.edge_type.as_deref() == Some(&edge_type.id)
            && ((line.from == init.from && line.to == init.to)
                || (line.from == init.to && line.to == init.from))
    });
    if repeated {
        return Err(CoreError::invalid(format!(
            "There is already a “{}” connection between these two members",
            edge_type.name
        )));
    }
    Ok(())
}

pub(crate) fn patched_edge(
    tx: &dyn Tx,
    ws: &str,
    frame: &Diagram,
    old: &Line,
    patch: EdgePatch,
) -> Result<Line, CoreError> {
    let mut new = old.clone();
    if let Some(key) = patch.edge_type {
        let edge_type = find_edge_type(frame, &key)?;
        let lines = live_lines(tx, ws, &frame.board_id)?;
        let typed: Vec<&Line> = lines
            .iter()
            .filter(|line| {
                line.edge == EdgeKind::Typed && line.diagram.as_deref() == Some(&frame.id)
            })
            .collect();
        let init = EdgeInit {
            diagram: frame.id.clone(),
            from: old.from.clone(),
            to: old.to.clone(),
            edge_type: edge_type.id.clone(),
            arrow: None,
            label: None,
        };
        check_not_repeated(&typed, &init, &edge_type, Some(&old.id))?;
        new.edge_type = Some(edge_type.id);
    }
    if let Some(arrow) = patch.arrow {
        new.arrow = Some(arrow);
    }
    if let Some(label) = patch.label {
        new.label = clean_label(label.as_deref())?;
    }
    Ok(new)
}

/// The label of a connection: trimmed, empty meaning none, at most [`LABEL_MAX`] characters.
pub(crate) fn clean_label(label: Option<&str>) -> Result<Option<String>, CoreError> {
    let Some(label) = label.map(str::trim).filter(|label| !label.is_empty()) else {
        return Ok(None);
    };
    if label.chars().count() > LABEL_MAX {
        return Err(CoreError::invalid(format!(
            "The label is longer than {LABEL_MAX} characters"
        )));
    }
    Ok(Some(label.to_owned()))
}

/// The kind of a plain line between two notes: an annotation when one is a member and the other is
/// loose, otherwise a common line. Set once, when the line is made.
pub(crate) fn plain_kind(
    tx: &dyn Tx,
    ws: &str,
    from: &str,
    to: &str,
) -> Result<EdgeKind, CoreError> {
    let linked = is_member(tx, ws, from)? != is_member(tx, ws, to)?;
    Ok(if linked {
        EdgeKind::Annotation
    } else {
        EdgeKind::Common
    })
}

/// Whether a line of kind annotation still joins one member and one loose note.
pub(crate) fn links_member_to_loose(tx: &dyn Tx, ws: &str, line: &Line) -> Result<bool, CoreError> {
    Ok(is_member(tx, ws, &line.from)? != is_member(tx, ws, &line.to)?)
}
