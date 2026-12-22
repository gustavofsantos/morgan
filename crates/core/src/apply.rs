//! An agent's batch on a diagram. Its operations run in order inside one change: all of them, or none.
//! A batch read at an older revision is refused with the ids that changed since, and nothing moves.

use std::collections::HashMap;

use morgan_protocol::{
    Address, Applied, Arrow, Author, Created, Diagram, DiagramOp, EdgePatch, EdgeType, Kind,
    MemberInit, NodeType, NoteColor, Written,
};
use serde_json::{Value, json};

use crate::edge::{EdgeInit, live_typed, patched_edge, typed_line};
use crate::items::{live_diagram, live_members, live_note, to_value};
use crate::member::{add_member, fit_frame, leave};
use crate::notes::check_text;
use crate::refusal::Refusal;
use crate::view::{Index, type_alias};
use crate::writer::{Writer, finish};
use crate::{Core, CoreError, Ctx, RecordKind, RecordRef};

/// The operations of a batch, in the shape of the agent's `lote`.
struct MemberAdd {
    node_type: String,
    text: String,
    color: Option<NoteColor>,
    near: Option<String>,
    reference: Option<String>,
}

struct EdgeAdd {
    from: String,
    to: String,
    edge_type: String,
    arrow: Option<Arrow>,
    label: Option<String>,
    reference: Option<String>,
}

impl Core {
    /// Applies `batch` to the diagram, read at `revision`: all of it, as one change, or nothing.
    pub fn diagram_apply(
        &mut self,
        ctx: &Ctx,
        diagram: &str,
        revision: i64,
        batch: Vec<DiagramOp>,
    ) -> Result<Written<Applied>, CoreError> {
        if batch.is_empty() {
            return Err(CoreError::invalid("The batch has no operations"));
        }
        let at = self.now();
        let board = {
            let tx = self.store.begin()?;
            live_diagram(tx.as_ref(), &ctx.workspace, diagram)?.board_id
        };
        let right = self.diagram_right(ctx, &board, at);
        let writer = Writer::new(self.store.begin()?, ctx, right, at, None);
        let frame = live_diagram(writer.tx.as_ref(), &ctx.workspace, diagram)?;
        let index = Index::load(writer.tx.as_ref(), &ctx.workspace, &frame)?;
        if frame.revision != revision {
            return Err(stale(&frame, revision, &index));
        }
        let mut run = Batch {
            writer,
            ws: ctx.workspace.clone(),
            author: ctx.author.clone(),
            frame,
            index,
            refs: HashMap::new(),
            created: Vec::new(),
        };
        for op in batch {
            run.op(op)?;
        }
        let (mut writer, created) = run.into_parts();
        fit_frame(&mut writer, diagram)?;
        let change = finish(self.events.as_ref(), &mut self.leases, writer)?;
        let frame = self.reread_diagram(&ctx.workspace, diagram)?;
        let index = {
            let tx = self.store.begin()?;
            Index::load(tx.as_ref(), &ctx.workspace, &frame)?
        };
        let created = created
            .into_iter()
            .map(|(reference, kind, id)| Created {
                reference,
                id: index.alias_of(&id).unwrap_or_default().to_owned(),
                address: Address::new(kind, id).to_string(),
            })
            .collect();
        Ok(Written {
            value: Applied {
                revision: frame.revision,
                created,
            },
            change,
        })
    }
}

/// The refusal of a batch read at an older revision: the short ids (or stable ids, once gone) of
/// what changed since.
fn stale(frame: &Diagram, revision: i64, index: &Index) -> CoreError {
    let changed: Vec<Value> = frame
        .changed
        .iter()
        .filter(|(_, at)| **at > revision)
        .map(|(id, _)| Value::String(index.alias_of(id).unwrap_or(id).to_owned()))
        .collect();
    CoreError::Refused(Refusal::new(
        "REVISAO_DESATUALIZADA",
        format!(
            "The diagram is at revision {} and the batch came from {revision}; read it again with diagram_read",
            frame.revision
        ),
        json!({"revisaoAtual": frame.revision, "alteradosDesde": changed}),
    ))
}

/// The state of one batch: the writer, the diagram, the short ids of the state it was read in, and
/// the names the batch gives the members and connections it creates.
struct Batch<'a> {
    writer: Writer<'a>,
    ws: String,
    author: Author,
    frame: Diagram,
    index: Index,
    /// `ref` names of this batch, to stable ids.
    refs: HashMap<String, String>,
    /// What the batch created: its `ref`, the kind and the stable id.
    created: Vec<(Option<String>, Kind, String)>,
}

impl<'a> Batch<'a> {
    /// The writer and what the batch created, for the change to be finished.
    fn into_parts(self) -> (Writer<'a>, Vec<(Option<String>, Kind, String)>) {
        (self.writer, self.created)
    }

    fn op(&mut self, op: DiagramOp) -> Result<(), CoreError> {
        match op {
            DiagramOp::MemberAdd {
                node_type,
                text,
                color,
                near,
                reference,
            } => self.member_add(MemberAdd {
                node_type,
                text,
                color,
                near,
                reference,
            }),
            DiagramOp::MemberUpdate {
                id,
                text,
                node_type,
                color,
            } => self.member_update(&id, text, node_type, color),
            DiagramOp::MemberLeave { id } => self.member_leave(&id),
            DiagramOp::EdgeAdd {
                from,
                to,
                edge_type,
                arrow,
                label,
                reference,
            } => self.edge_add(EdgeAdd {
                from,
                to,
                edge_type,
                arrow,
                label,
                reference,
            }),
            DiagramOp::EdgeUpdate {
                id,
                edge_type,
                arrow,
                label,
            } => self.edge_update(&id, edge_type, arrow, label),
            DiagramOp::EdgeRemove { id } => self.edge_remove(&id),
        }
    }

    fn member_add(&mut self, spec: MemberAdd) -> Result<(), CoreError> {
        let node = self.node_type(&spec.node_type)?;
        let near = spec
            .near
            .as_deref()
            .map(|key| self.member_id(key))
            .transpose()?;
        let members = live_members(self.writer.tx.as_ref(), &self.ws, &self.frame.id)?;
        let init = MemberInit {
            node_type: node.id,
            text: spec.text,
            own_color: spec.color,
            x: None,
            y: None,
            near,
        };
        let note = add_member(&mut self.writer, &self.frame, &members, &init, &self.author)?;
        self.remember(spec.reference, Kind::Note, note.id)
    }

    fn member_update(
        &mut self,
        key: &str,
        text: Option<String>,
        node_type: Option<String>,
        color: Option<Option<NoteColor>>,
    ) -> Result<(), CoreError> {
        let id = self.member_id(key)?;
        let old = live_note(self.writer.tx.as_ref(), &self.ws, &id)?;
        let mut new = old.clone();
        if let Some(text) = text {
            check_text(&text)?;
            new.text = text;
        }
        if let Some(key) = node_type {
            new.node_type = Some(self.node_type(&key)?.id);
        }
        if let Some(color) = color {
            new.own_color = color;
        }
        self.write_note(&id, &old, &new)
    }

    fn member_leave(&mut self, key: &str) -> Result<(), CoreError> {
        let id = self.member_id(key)?;
        let member = live_note(self.writer.tx.as_ref(), &self.ws, &id)?;
        leave(&mut self.writer, &member, &self.frame)
    }

    fn edge_add(&mut self, spec: EdgeAdd) -> Result<(), CoreError> {
        let from = self.member_id(&spec.from)?;
        let to = self.member_id(&spec.to)?;
        let edge_type = self.edge_type(&spec.edge_type)?;
        let init = EdgeInit {
            diagram: self.frame.id.clone(),
            from,
            to,
            edge_type: edge_type.id.clone(),
            arrow: spec.arrow,
            label: spec.label,
        };
        let line = typed_line(
            self.writer.tx.as_ref(),
            &self.ws,
            &self.frame,
            &init,
            &edge_type,
        )?;
        self.writer.create(
            RecordRef {
                kind: RecordKind::Line,
                id: &line.id,
                board: &line.board_id,
            },
            &to_value(&line),
        )?;
        self.remember(spec.reference, Kind::Line, line.id)
    }

    fn edge_update(
        &mut self,
        key: &str,
        edge_type: Option<String>,
        arrow: Option<Arrow>,
        label: Option<Option<String>>,
    ) -> Result<(), CoreError> {
        let id = self.edge_id(key)?;
        let old = live_typed(self.writer.tx.as_ref(), &self.ws, &id)?;
        let patch = EdgePatch {
            edge_type: edge_type
                .map(|key| self.edge_type(&key))
                .transpose()?
                .map(|t| t.id),
            arrow,
            label,
        };
        let new = patched_edge(self.writer.tx.as_ref(), &self.ws, &self.frame, &old, patch)?;
        self.write_line(&id, &old, &new)
    }

    fn edge_remove(&mut self, key: &str) -> Result<(), CoreError> {
        let id = self.edge_id(key)?;
        let old = live_typed(self.writer.tx.as_ref(), &self.ws, &id)?;
        let archived = morgan_protocol::Line {
            archived_at: Some(self.writer.at),
            ..old.clone()
        };
        self.write_line(&id, &old, &archived)
    }

    /// The stable id of a member of the diagram, named by a short id of the state read or by a `ref`
    /// of this batch.
    fn member_id(&self, key: &str) -> Result<String, CoreError> {
        let id = self.resolve(key)?;
        let note = live_note(self.writer.tx.as_ref(), &self.ws, &id)?;
        if note.diagram.as_deref() != Some(self.frame.id.as_str()) {
            return Err(CoreError::invalid(format!(
                "{key} is not a member of this diagram"
            )));
        }
        Ok(id)
    }

    /// The stable id of a typed connection of the diagram.
    fn edge_id(&self, key: &str) -> Result<String, CoreError> {
        let id = self.resolve(key)?;
        let line = live_typed(self.writer.tx.as_ref(), &self.ws, &id)?;
        if line.diagram.as_deref() != Some(self.frame.id.as_str()) {
            return Err(CoreError::invalid(format!(
                "{key} is not a connection of this diagram"
            )));
        }
        Ok(id)
    }

    fn resolve(&self, key: &str) -> Result<String, CoreError> {
        if let Some(id) = self.refs.get(key) {
            return Ok(id.clone());
        }
        self.index.stable_of(key).map(str::to_owned).ok_or_else(|| {
            CoreError::invalid(format!(
                "There is no {key} in this diagram; read it with diagram_read"
            ))
        })
    }

    /// A node type of the diagram by its short id, id or name.
    fn node_type(&self, key: &str) -> Result<NodeType, CoreError> {
        let found = self
            .frame
            .notation
            .node_types
            .iter()
            .enumerate()
            .find(|(at, node)| key == type_alias('t', *at) || key == node.id || key == node.name);
        match found {
            Some((_, node)) => Ok(node.clone()),
            None => {
                let valid: Vec<Value> = self
                    .frame
                    .notation
                    .node_types
                    .iter()
                    .enumerate()
                    .map(|(at, node)| json!({"id": type_alias('t', at), "nome": node.name}))
                    .collect();
                Err(unknown_type("node", key, valid))
            }
        }
    }

    /// A connection type of the diagram by its short id, id or name.
    fn edge_type(&self, key: &str) -> Result<EdgeType, CoreError> {
        let found = self
            .frame
            .notation
            .edge_types
            .iter()
            .enumerate()
            .find(|(at, edge)| key == type_alias('c', *at) || key == edge.id || key == edge.name);
        match found {
            Some((_, edge)) => Ok(edge.clone()),
            None => {
                let valid: Vec<Value> = self
                    .frame
                    .notation
                    .edge_types
                    .iter()
                    .enumerate()
                    .map(|(at, edge)| json!({"id": type_alias('c', at), "nome": edge.name}))
                    .collect();
                Err(unknown_type("connection", key, valid))
            }
        }
    }

    fn remember(
        &mut self,
        reference: Option<String>,
        kind: Kind,
        id: String,
    ) -> Result<(), CoreError> {
        if let Some(name) = &reference {
            if self.refs.contains_key(name) {
                return Err(CoreError::invalid(format!(
                    "The ref {name} was already used in this batch"
                )));
            }
            self.refs.insert(name.clone(), id.clone());
        }
        self.created.push((reference, kind, id));
        Ok(())
    }

    fn write_note(
        &mut self,
        id: &str,
        old: &morgan_protocol::Note,
        new: &morgan_protocol::Note,
    ) -> Result<(), CoreError> {
        self.writer.update(
            RecordRef {
                kind: RecordKind::Note,
                id,
                board: &self.frame.board_id,
            },
            &to_value(old),
            &to_value(new),
        )
    }

    fn write_line(
        &mut self,
        id: &str,
        old: &morgan_protocol::Line,
        new: &morgan_protocol::Line,
    ) -> Result<(), CoreError> {
        self.writer.update(
            RecordRef {
                kind: RecordKind::Line,
                id,
                board: &self.frame.board_id,
            },
            &to_value(old),
            &to_value(new),
        )
    }
}

fn unknown_type(what: &str, key: &str, valid: Vec<Value>) -> CoreError {
    CoreError::Refused(Refusal::new(
        "TIPO_INEXISTENTE",
        format!("There is no {what} type {key} in this diagram; agents do not create types"),
        json!({"validos": valid}),
    ))
}
