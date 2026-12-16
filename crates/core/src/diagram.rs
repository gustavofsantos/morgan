//! Diagrams: a frame on a whiteboard, created from a template, moved and renamed by the person,
//! given its notation changes, and archived. Archiving takes the members out as loose notes and the
//! typed connections out as common lines; nothing is deleted.

use std::collections::BTreeMap;

use morgan_protocol::{
    Address, Diagram, DiagramPatch, EdgeKind, EdgeType, Item, Layout, NodeType, Notation,
    NotationChange, Written,
};

use crate::frame::{FRAME_H, FRAME_W};
use crate::items::{live_board, live_diagram, live_lines, live_members, to_value};
use crate::member::leave;
use crate::template::{self, next_color};
use crate::writer::{Writer, finish};
use crate::{Core, CoreError, Ctx, RecordKind, RecordRef, Tx, new_id};

const TITLE_MAX: usize = 200;
const PURPOSE_MAX: usize = 300;
/// The most node types and connection types of a diagram's notation.
pub const MAX_TYPES: usize = 10;

/// What a new diagram is made of.
#[derive(Clone, Debug, PartialEq)]
pub struct NewDiagram {
    pub board: String,
    pub title: String,
    pub purpose: String,
    pub template: String,
    pub x: f64,
    pub y: f64,
}

impl Core {
    pub fn create_diagram(
        &mut self,
        ctx: &Ctx,
        new: NewDiagram,
    ) -> Result<Written<Diagram>, CoreError> {
        let title = clean_title(&new.title)?;
        let purpose = clean_purpose(&new.purpose)?;
        let notation = template::notation(&new.template)
            .ok_or_else(|| CoreError::invalid(format!("Não há o modelo {}", new.template)))?;
        let at = self.now();
        let right = self.right(ctx, at)?;
        let mut writer = Writer::new(self.store.begin()?, ctx, right, at, None);
        let board = live_board(writer.tx.as_ref(), &ctx.workspace, &new.board)?;
        if board.layout != Layout::Whiteboard {
            return Err(CoreError::invalid(
                "Diagramas ficam num quadro de notas livres, não num taskboard",
            ));
        }
        let id = new_id();
        let diagram = Diagram {
            address: Address::diagram(&id),
            id: id.clone(),
            board_id: board.id.clone(),
            title,
            purpose,
            x: finite(new.x)?,
            y: finite(new.y)?,
            w: FRAME_W,
            h: FRAME_H,
            revision: 0,
            notation,
            changed: BTreeMap::new(),
            created_at: at,
            archived_at: None,
        };
        writer.create(
            RecordRef {
                kind: RecordKind::Diagram,
                id: &id,
                board: &board.id,
            },
            &to_value(&diagram),
        )?;
        let change = finish(self.events.as_ref(), &mut self.leases, writer)?;
        let value = self.reread_diagram(&ctx.workspace, &id)?;
        Ok(Written { value, change })
    }

    /// Renames or moves a diagram. Its members move with it, since they sit relative to the frame.
    pub fn update_diagram(
        &mut self,
        ctx: &Ctx,
        diagram: &str,
        patch: DiagramPatch,
    ) -> Result<Written<Diagram>, CoreError> {
        let at = self.now();
        let right = self.right(ctx, at)?;
        let mut writer = Writer::new(self.store.begin()?, ctx, right, at, None);
        let old = live_diagram(writer.tx.as_ref(), &ctx.workspace, diagram)?;
        let new = Diagram {
            title: match patch.title {
                Some(title) => clean_title(&title)?,
                None => old.title.clone(),
            },
            purpose: match patch.purpose {
                Some(purpose) => clean_purpose(&purpose)?,
                None => old.purpose.clone(),
            },
            x: patch.x.map(finite).transpose()?.unwrap_or(old.x),
            y: patch.y.map(finite).transpose()?.unwrap_or(old.y),
            ..old.clone()
        };
        writer.update(
            RecordRef {
                kind: RecordKind::Diagram,
                id: diagram,
                board: &old.board_id,
            },
            &to_value(&old),
            &to_value(&new),
        )?;
        let change = finish(self.events.as_ref(), &mut self.leases, writer)?;
        let value = self.reread_diagram(&ctx.workspace, diagram)?;
        Ok(Written { value, change })
    }

    /// The person changes a type of a diagram's notation. Renaming keeps the id; the other diagrams
    /// keep their own notation.
    pub fn edit_notation(
        &mut self,
        ctx: &Ctx,
        diagram: &str,
        change: NotationChange,
    ) -> Result<Written<Diagram>, CoreError> {
        let at = self.now();
        let right = self.right(ctx, at)?;
        let mut writer = Writer::new(self.store.begin()?, ctx, right, at, None);
        let ws = ctx.workspace.clone();
        let old = live_diagram(writer.tx.as_ref(), &ws, diagram)?;
        let in_use = usage(writer.tx.as_ref(), &ws, &old, &change)?;
        let notation = edited(old.notation.clone(), change, in_use)?;
        let new = Diagram {
            notation,
            ..old.clone()
        };
        writer.update(
            RecordRef {
                kind: RecordKind::Diagram,
                id: diagram,
                board: &old.board_id,
            },
            &to_value(&old),
            &to_value(&new),
        )?;
        let change = finish(self.events.as_ref(), &mut self.leases, writer)?;
        let value = self.reread_diagram(&ws, diagram)?;
        Ok(Written { value, change })
    }

    /// Archives a diagram. Its members become loose notes where they stand, and its typed
    /// connections become common lines. Undo brings the diagram back as it was.
    pub fn archive_diagram(&mut self, ctx: &Ctx, id: &str) -> Result<Written<Item>, CoreError> {
        let at = self.now();
        let right = self.right(ctx, at)?;
        let mut writer = Writer::new(self.store.begin()?, ctx, right, at, None);
        let ws = ctx.workspace.clone();
        let frame = live_diagram(writer.tx.as_ref(), &ws, id)?;
        for member in live_members(writer.tx.as_ref(), &ws, id)? {
            leave(&mut writer, &member, &frame)?;
        }
        let archived = Diagram {
            archived_at: Some(at),
            ..frame.clone()
        };
        writer.update(
            RecordRef {
                kind: RecordKind::Diagram,
                id,
                board: &frame.board_id,
            },
            &to_value(&frame),
            &to_value(&archived),
        )?;
        let change = finish(self.events.as_ref(), &mut self.leases, writer)?;
        let value = Item::Diagram(self.reread_diagram(&ws, id)?);
        Ok(Written { value, change })
    }

    pub(crate) fn reread_diagram(&mut self, ws: &str, id: &str) -> Result<Diagram, CoreError> {
        let tx = self.store.begin()?;
        crate::items::get::<Diagram>(tx.as_ref(), ws, RecordKind::Diagram, id)?
            .ok_or_else(|| CoreError::not_found(format!("O diagrama {id}")))
    }
}

/// How many members and connections use each type a notation change removes or changes.
#[derive(Default)]
struct Usage {
    members: usize,
    connections: usize,
}

fn usage(
    tx: &dyn Tx,
    ws: &str,
    frame: &Diagram,
    change: &NotationChange,
) -> Result<Usage, CoreError> {
    let (node, edge) = match change {
        NotationChange::RemoveNodeType { node_type } => (Some(node_type.as_str()), None),
        NotationChange::RemoveEdgeType { edge_type } => (None, Some(edge_type.as_str())),
        _ => return Ok(Usage::default()),
    };
    let members = match node {
        Some(id) => live_members(tx, ws, &frame.id)?
            .iter()
            .filter(|note| note.node_type.as_deref() == Some(id))
            .count(),
        None => 0,
    };
    let connections = match edge {
        Some(id) => live_lines(tx, ws, &frame.board_id)?
            .iter()
            .filter(|line| {
                line.edge == EdgeKind::Typed
                    && line.diagram.as_deref() == Some(&frame.id)
                    && line.edge_type.as_deref() == Some(id)
            })
            .count(),
        None => 0,
    };
    Ok(Usage {
        members,
        connections,
    })
}

/// The notation after `change`. A type in use is not removed.
fn edited(
    mut notation: Notation,
    change: NotationChange,
    in_use: Usage,
) -> Result<Notation, CoreError> {
    match change {
        NotationChange::AddNodeType {
            name,
            color,
            description,
        } => {
            room_for(notation.node_types.len())?;
            let color = color.unwrap_or_else(|| next_color(notation.node_types.len()));
            notation.node_types.push(NodeType {
                id: new_id(),
                name: clean_name(&name)?,
                color,
                description: description.trim().to_owned(),
            });
        }
        NotationChange::UpdateNodeType {
            node_type,
            name,
            color,
            description,
        } => {
            let found = find_mut(&mut notation.node_types, &node_type, |t| &t.id)?;
            if let Some(name) = name {
                found.name = clean_name(&name)?;
            }
            if let Some(color) = color {
                found.color = color;
            }
            if let Some(description) = description {
                found.description = description.trim().to_owned();
            }
        }
        NotationChange::RemoveNodeType { node_type } => {
            let name = find_mut(&mut notation.node_types, &node_type, |t| &t.id)?
                .name
                .clone();
            refuse_in_use(&name, in_use.members, "membros")?;
            notation.node_types.retain(|t| t.id != node_type);
        }
        NotationChange::AddEdgeType {
            name,
            arrow,
            description,
        } => {
            room_for(notation.edge_types.len())?;
            notation.edge_types.push(EdgeType {
                id: new_id(),
                name: clean_name(&name)?,
                arrow,
                description: description.trim().to_owned(),
            });
        }
        NotationChange::UpdateEdgeType {
            edge_type,
            name,
            arrow,
            description,
        } => {
            let found = find_mut(&mut notation.edge_types, &edge_type, |t| &t.id)?;
            if let Some(name) = name {
                found.name = clean_name(&name)?;
            }
            if let Some(arrow) = arrow {
                found.arrow = arrow;
            }
            if let Some(description) = description {
                found.description = description.trim().to_owned();
            }
        }
        NotationChange::RemoveEdgeType { edge_type } => {
            let name = find_mut(&mut notation.edge_types, &edge_type, |t| &t.id)?
                .name
                .clone();
            refuse_in_use(&name, in_use.connections, "conexões")?;
            notation.edge_types.retain(|t| t.id != edge_type);
        }
    }
    Ok(notation)
}

fn room_for(count: usize) -> Result<(), CoreError> {
    if count >= MAX_TYPES {
        return Err(CoreError::invalid(format!(
            "Um diagrama tem no máximo {MAX_TYPES} tipos de nó e {MAX_TYPES} de conexão"
        )));
    }
    Ok(())
}

fn refuse_in_use(name: &str, count: usize, what: &str) -> Result<(), CoreError> {
    if count > 0 {
        return Err(CoreError::invalid(format!(
            "O tipo {name} está em uso por {count} {what}; tire-os antes de excluir o tipo"
        )));
    }
    Ok(())
}

fn find_mut<'a, T>(
    types: &'a mut [T],
    id: &str,
    key: impl Fn(&T) -> &String,
) -> Result<&'a mut T, CoreError> {
    types
        .iter_mut()
        .find(|known| key(known) == id)
        .ok_or_else(|| CoreError::not_found(format!("O tipo {id}")))
}

fn clean_title(title: &str) -> Result<String, CoreError> {
    let title = title.trim();
    if title.chars().count() > TITLE_MAX {
        return Err(CoreError::invalid(format!(
            "O título passa de {TITLE_MAX} caracteres"
        )));
    }
    Ok(if title.is_empty() {
        "Sem título".to_owned()
    } else {
        title.to_owned()
    })
}

fn clean_purpose(purpose: &str) -> Result<String, CoreError> {
    let purpose = purpose.trim();
    if purpose.chars().count() > PURPOSE_MAX {
        return Err(CoreError::invalid(format!(
            "O propósito passa de {PURPOSE_MAX} caracteres"
        )));
    }
    Ok(purpose.to_owned())
}

/// A type's name: trimmed, not empty, at most 40 characters.
pub(crate) fn clean_name(name: &str) -> Result<String, CoreError> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 40 {
        return Err(CoreError::invalid(
            "O nome do tipo tem de 1 a 40 caracteres",
        ));
    }
    Ok(name.to_owned())
}

fn finite(value: f64) -> Result<f64, CoreError> {
    if value.is_finite() {
        Ok(value)
    } else {
        Err(CoreError::invalid("Posição inválida"))
    }
}
