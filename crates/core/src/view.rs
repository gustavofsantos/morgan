//! What an agent reads of a diagram: its revision, title, purpose, notation, members, connections and
//! annotations, with short ids next to the names. No coordinates. The short ids are read-time aliases
//! by position; the stable ids underneath never change.

use std::collections::HashMap;

use morgan_protocol::{Arrow, Diagram, EdgeKind, Line, Note};
use serde_json::{Value, json};

use crate::edge::links_member_to_loose;
use crate::items::{live_diagram, live_lines, live_members, live_notes};
use crate::{Core, CoreError, Ctx, Tx};

/// The format of `diagram_read`; it grows when the shape changes.
pub const DIAGRAM_FORMAT: u32 = 1;

/// A diagram's live members, typed connections and annotations, in creation order.
pub(crate) struct Index {
    pub members: Vec<Note>,
    pub edges: Vec<Line>,
    /// Loose notes linked to a member by an annotation line, with the line.
    pub annotations: Vec<(Note, Line)>,
    /// The short id of each member, connection and annotation, by stable id.
    aliases: HashMap<String, String>,
    /// And the stable id of each short id.
    stable: HashMap<String, String>,
}

impl Index {
    pub fn load(tx: &dyn Tx, ws: &str, frame: &Diagram) -> Result<Self, CoreError> {
        let members = live_members(tx, ws, &frame.id)?;
        let member_ids: Vec<&str> = members.iter().map(|note| note.id.as_str()).collect();
        let lines = live_lines(tx, ws, &frame.board_id)?;
        let edges: Vec<Line> = lines
            .iter()
            .filter(|line| {
                line.edge == EdgeKind::Typed
                    && line.diagram.as_deref() == Some(&frame.id)
                    && member_ids.contains(&line.from.as_str())
                    && member_ids.contains(&line.to.as_str())
            })
            .cloned()
            .collect();
        let notes = live_notes(tx, ws, &frame.board_id)?;
        let mut annotations = Vec::new();
        for line in lines
            .iter()
            .filter(|line| line.edge == EdgeKind::Annotation)
        {
            if !links_member_to_loose(tx, ws, line)? {
                continue;
            }
            let (member, loose) = if member_ids.contains(&line.from.as_str()) {
                (&line.from, &line.to)
            } else {
                (&line.to, &line.from)
            };
            if !member_ids.contains(&member.as_str()) {
                continue;
            }
            if let Some(note) = notes
                .iter()
                .find(|note| &note.id == loose && note.diagram.is_none())
            {
                annotations.push((note.clone(), line.clone()));
            }
        }
        let mut index = Self {
            members,
            edges,
            annotations,
            aliases: HashMap::new(),
            stable: HashMap::new(),
        };
        index.number();
        Ok(index)
    }

    fn number(&mut self) {
        let members: Vec<String> = self.members.iter().map(|note| note.id.clone()).collect();
        let edges: Vec<String> = self.edges.iter().map(|line| line.id.clone()).collect();
        let loose: Vec<String> = self
            .annotations
            .iter()
            .map(|(note, _)| note.id.clone())
            .collect();
        for (prefix, ids) in [("n", members), ("e", edges), ("a", loose)] {
            for (at, id) in ids.into_iter().enumerate() {
                let alias = format!("{prefix}{}", at + 1);
                self.stable.insert(alias.clone(), id.clone());
                self.aliases.insert(id, alias);
            }
        }
    }

    /// The short id of a stable id, if it is a live member, connection or annotation.
    pub fn alias_of(&self, id: &str) -> Option<&str> {
        self.aliases.get(id).map(String::as_str)
    }

    /// The stable id a short id names in this index.
    pub fn stable_of(&self, alias: &str) -> Option<&str> {
        self.stable.get(alias).map(String::as_str)
    }

    /// The member a note is, by its stable id.
    pub fn member(&self, id: &str) -> Option<&Note> {
        self.members.iter().find(|note| note.id == id)
    }
}

/// The word an arrow has in the agent's view.
pub(crate) fn arrow_word(arrow: Arrow) -> &'static str {
    match arrow {
        Arrow::End => "fim",
        Arrow::Both => "dois_lados",
        Arrow::Neither => "nenhuma",
    }
}

/// The short id of the `index`th node or connection type of a notation.
pub(crate) fn type_alias(prefix: char, index: usize) -> String {
    format!("{prefix}{}", index + 1)
}

impl Core {
    /// `diagram_read`: the diagram as an agent reads it.
    pub fn diagram_read(&mut self, ctx: &Ctx, diagram: &str) -> Result<Value, CoreError> {
        let tx = self.store.begin()?;
        let frame = live_diagram(tx.as_ref(), &ctx.workspace, diagram)?;
        let index = Index::load(tx.as_ref(), &ctx.workspace, &frame)?;
        Ok(render(&frame, &index))
    }
}

fn render(frame: &Diagram, index: &Index) -> Value {
    let node_types: Vec<Value> = frame
        .notation
        .node_types
        .iter()
        .enumerate()
        .map(|(at, node)| {
            json!({"id": type_alias('t', at), "nome": node.name, "descricao": node.description})
        })
        .collect();
    let edge_types: Vec<Value> = frame
        .notation
        .edge_types
        .iter()
        .enumerate()
        .map(|(at, edge)| {
            json!({
                "id": type_alias('c', at),
                "nome": edge.name,
                "seta": arrow_word(edge.arrow),
                "descricao": edge.description,
            })
        })
        .collect();
    json!({
        "formato": DIAGRAM_FORMAT,
        "endereco": frame.address,
        "revisao": frame.revision,
        "titulo": frame.title,
        "proposito": frame.purpose,
        "notacao": {"origem": frame.notation.template, "tipos": node_types, "conexoes": edge_types},
        "membros": members_json(frame, index),
        "conexoes": edges_json(frame, index),
        "anotacoes": annotations_json(index),
    })
}

/// The alias and name of a member's node type; empty when the type is gone.
fn node_type_of(frame: &Diagram, id: Option<&String>) -> (String, String) {
    frame
        .notation
        .node_types
        .iter()
        .enumerate()
        .find(|(_, node)| Some(&node.id) == id)
        .map(|(at, node)| (type_alias('t', at), node.name.clone()))
        .unwrap_or_default()
}

/// The alias and name of a connection's type; empty when the type is gone.
fn edge_type_of(frame: &Diagram, id: Option<&String>) -> (String, String) {
    frame
        .notation
        .edge_types
        .iter()
        .enumerate()
        .find(|(_, edge)| Some(&edge.id) == id)
        .map(|(at, edge)| (type_alias('c', at), edge.name.clone()))
        .unwrap_or_default()
}

fn members_json(frame: &Diagram, index: &Index) -> Vec<Value> {
    index
        .members
        .iter()
        .map(|note| {
            let (tipo, tipo_nome) = node_type_of(frame, note.node_type.as_ref());
            json!({
                "id": index.alias_of(&note.id).unwrap_or_default(),
                "tipo": tipo,
                "tipoNome": tipo_nome,
                "texto": note.text,
                "corPropria": note.own_color,
            })
        })
        .collect()
}

fn edges_json(frame: &Diagram, index: &Index) -> Vec<Value> {
    index
        .edges
        .iter()
        .map(|line| {
            let (tipo, tipo_nome) = edge_type_of(frame, line.edge_type.as_ref());
            json!({
                "id": index.alias_of(&line.id).unwrap_or_default(),
                "origem": index.alias_of(&line.from).unwrap_or_default(),
                "destino": index.alias_of(&line.to).unwrap_or_default(),
                "tipo": tipo,
                "tipoNome": tipo_nome,
                "seta": arrow_word(line.arrow.unwrap_or_default()),
                "rotulo": line.label,
            })
        })
        .collect()
}

fn annotations_json(index: &Index) -> Vec<Value> {
    index
        .annotations
        .iter()
        .map(|(note, line)| {
            let member = if index.member(&line.from).is_some() {
                &line.from
            } else {
                &line.to
            };
            json!({
                "id": index.alias_of(&note.id).unwrap_or_default(),
                "texto": note.text,
                "membro": index.alias_of(member).unwrap_or_default(),
                "foraDoDiagrama": true,
            })
        })
        .collect()
}
