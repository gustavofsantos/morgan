//! Diagrams: a frame on a whiteboard, with members (notes that belong to it) and typed connections
//! between them. A diagram carries its own copy of the notation (node types and connection types),
//! so renaming a type changes that diagram only.

use std::collections::BTreeMap;

use serde::{Deserialize, Deserializer, Serialize};

use crate::items::{Millis, NoteColor};

/// Where a connection's arrow points. `End` is the default of a verb: to whoever is called, used,
/// read or written. Serialised as the words the agent sees.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Default)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub enum Arrow {
    #[default]
    #[serde(rename = "fim")]
    End,
    #[serde(rename = "dois_lados")]
    Both,
    #[serde(rename = "nenhuma")]
    Neither,
}

/// The kind of an edge, stored on every line: a plain line between notes (`Common`), a typed
/// connection between two members of one diagram (`Typed`), or a loose note linked to a member by a
/// plain line (`Annotation`, shown to the agent as outside the diagram).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Default)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "lowercase")]
pub enum EdgeKind {
    #[default]
    Common,
    Typed,
    Annotation,
}

/// A node type of a diagram's notation: a name, a colour and a description that tells an agent
/// what the name means here.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct NodeType {
    pub id: String,
    pub name: String,
    pub color: NoteColor,
    pub description: String,
}

/// A connection type: a verb, its default arrow (copied to each new connection) and a description.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct EdgeType {
    pub id: String,
    pub name: String,
    pub arrow: Arrow,
    pub description: String,
}

/// A diagram's notation: a copy made from a template, which remembers the template it came from.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, Default)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct Notation {
    /// `arquitetura`, `fluxo` or `vazio`.
    pub template: String,
    pub node_types: Vec<NodeType>,
    pub edge_types: Vec<EdgeType>,
}

/// A diagram: a frame at `x`, `y` on its board. Members sit relative to the frame.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct Diagram {
    pub id: String,
    pub address: String,
    pub board_id: String,
    pub title: String,
    pub purpose: String,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    /// Grows with every change to the diagram or its members. `diagram_apply` refuses a batch that
    /// was read at an older revision.
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub revision: i64,
    pub notation: Notation,
    /// For each item (note or line) of this diagram that changed: the revision that changed it last.
    #[serde(default)]
    #[cfg_attr(feature = "ts", ts(type = "{ [key in string]: number }"))]
    pub changed: BTreeMap<String, i64>,
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub created_at: Millis,
    #[cfg_attr(feature = "ts", ts(type = "number | null"))]
    pub archived_at: Option<Millis>,
}

/// The fields of a diagram to change; absent fields stay.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export, optional_fields))]
#[serde(rename_all = "camelCase", default)]
pub struct DiagramPatch {
    pub title: Option<String>,
    pub purpose: Option<String>,
    pub x: Option<f64>,
    pub y: Option<f64>,
}

/// The fields of a connection to change. `label: null` removes the label.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export, optional_fields))]
#[serde(rename_all = "camelCase", default)]
pub struct EdgePatch {
    pub edge_type: Option<String>,
    pub arrow: Option<Arrow>,
    #[serde(
        deserialize_with = "double_option",
        skip_serializing_if = "Option::is_none"
    )]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub label: Option<Option<String>>,
}

/// A new member. Without `x` and `y` it goes to the first free place beside `near` (a member) or,
/// without that, at the centre of the frame.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export, optional_fields))]
#[serde(rename_all = "camelCase", default)]
pub struct MemberInit {
    pub node_type: String,
    pub text: String,
    pub own_color: Option<NoteColor>,
    /// Relative to the frame.
    pub x: Option<f64>,
    pub y: Option<f64>,
    pub near: Option<String>,
}

/// A change to the notation of one diagram, made by the person.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export, optional_fields))]
#[serde(tag = "op", rename_all = "camelCase")]
pub enum NotationChange {
    AddNodeType {
        name: String,
        color: Option<NoteColor>,
        description: String,
    },
    UpdateNodeType {
        node_type: String,
        name: Option<String>,
        color: Option<NoteColor>,
        description: Option<String>,
    },
    RemoveNodeType {
        node_type: String,
    },
    AddEdgeType {
        name: String,
        arrow: Arrow,
        description: String,
    },
    UpdateEdgeType {
        edge_type: String,
        name: Option<String>,
        arrow: Option<Arrow>,
        description: Option<String>,
    },
    RemoveEdgeType {
        edge_type: String,
    },
}

/// One operation of an agent's batch. The `ref` of a member added earlier in the batch names it in
/// the operations that follow. Ids are the short ids `diagram_read` gave (`n1`, `e2`, …).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export, optional_fields))]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum DiagramOp {
    MemberAdd {
        #[serde(rename = "tipo")]
        node_type: String,
        #[serde(rename = "texto")]
        text: String,
        #[serde(rename = "cor", default)]
        #[cfg_attr(feature = "ts", ts(optional))]
        color: Option<NoteColor>,
        #[serde(rename = "perto", default)]
        near: Option<String>,
        #[serde(rename = "ref", default)]
        reference: Option<String>,
    },
    MemberUpdate {
        id: String,
        #[serde(rename = "texto", default)]
        text: Option<String>,
        #[serde(rename = "tipo", default)]
        node_type: Option<String>,
        /// Absent keeps the colour, `null` clears it.
        #[serde(
            rename = "cor",
            default,
            deserialize_with = "double_option",
            skip_serializing_if = "Option::is_none"
        )]
        #[cfg_attr(feature = "ts", ts(optional))]
        color: Option<Option<NoteColor>>,
    },
    MemberLeave {
        id: String,
    },
    EdgeAdd {
        #[serde(rename = "origem")]
        from: String,
        #[serde(rename = "destino")]
        to: String,
        #[serde(rename = "tipo")]
        edge_type: String,
        #[serde(rename = "seta", default)]
        arrow: Option<Arrow>,
        #[serde(rename = "rotulo", default)]
        label: Option<String>,
        #[serde(rename = "ref", default)]
        reference: Option<String>,
    },
    EdgeUpdate {
        id: String,
        #[serde(rename = "tipo", default)]
        edge_type: Option<String>,
        #[serde(rename = "seta", default)]
        arrow: Option<Arrow>,
        /// Absent keeps the label, `null` removes it.
        #[serde(
            rename = "rotulo",
            default,
            deserialize_with = "double_option",
            skip_serializing_if = "Option::is_none"
        )]
        #[cfg_attr(feature = "ts", ts(optional))]
        label: Option<Option<String>>,
    },
    EdgeRemove {
        id: String,
    },
}

/// What a batch created: the short id it has now and its address.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct Created {
    #[serde(rename = "ref", skip_serializing_if = "Option::is_none")]
    pub reference: Option<String>,
    pub id: String,
    pub address: String,
}

/// The result of an applied batch: the diagram's new revision and what it created.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct Applied {
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub revision: i64,
    pub created: Vec<Created>,
}

/// Distinguishes an absent field (`None`) from `null` (`Some(None)`), for fields that may be cleared.
pub fn double_option<'de, T, D>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
where
    T: Deserialize<'de>,
    D: Deserializer<'de>,
{
    Option::<T>::deserialize(deserializer).map(Some)
}
