//! The notations a new diagram starts from. A diagram gets a copy, with new ids, and keeps the name
//! of the template it came from.

use morgan_protocol::{Arrow, EdgeType, NodeType, Notation, NoteColor};

use crate::new_id;

/// The colours node types take in turn; the eighth type repeats the first.
pub const PALETTE: [NoteColor; 7] = [
    NoteColor::Yellow,
    NoteColor::Orange,
    NoteColor::Pink,
    NoteColor::Purple,
    NoteColor::Blue,
    NoteColor::Green,
    NoteColor::White,
];

/// The colour of the next node type of a notation with `count` types.
pub fn next_color(count: usize) -> NoteColor {
    PALETTE[count % PALETTE.len()]
}

type NodeSpec = (&'static str, NoteColor, &'static str);
type EdgeSpec = (&'static str, Arrow, &'static str);

/// The notation of a template, copied with new ids; `None` for an unknown template.
pub fn notation(template: &str) -> Option<Notation> {
    let (nodes, edges): (&[NodeSpec], &[EdgeSpec]) = match template {
        "arquitetura" => (&ARCHITECTURE_NODES, &ARCHITECTURE_EDGES),
        "fluxo" => (&FLOW_NODES, &FLOW_EDGES),
        "vazio" => (&[], &[]),
        _ => return None,
    };
    Some(Notation {
        template: template.to_owned(),
        node_types: nodes
            .iter()
            .map(|(name, color, description)| NodeType {
                id: new_id(),
                name: (*name).to_owned(),
                color: *color,
                description: (*description).to_owned(),
            })
            .collect(),
        edge_types: edges
            .iter()
            .map(|(name, arrow, description)| EdgeType {
                id: new_id(),
                name: (*name).to_owned(),
                arrow: *arrow,
                description: (*description).to_owned(),
            })
            .collect(),
    })
}

const ARCHITECTURE_NODES: [NodeSpec; 5] = [
    ("person", NoteColor::Yellow, "Who uses the system"),
    (
        "service",
        NoteColor::Blue,
        "A process of ours that runs and answers",
    ),
    ("database", NoteColor::Purple, "Where the data is kept"),
    ("queue", NoteColor::Pink, "Messages waiting for a consumer"),
    (
        "external system",
        NoteColor::White,
        "Another company's system",
    ),
];

const ARCHITECTURE_EDGES: [EdgeSpec; 6] = [
    ("uses", Arrow::End, "A person uses a screen"),
    (
        "calls",
        Arrow::End,
        "Asks for something and waits for the answer",
    ),
    ("writes", Arrow::End, "Stores data"),
    ("publishes", Arrow::End, "Puts a message on a queue"),
    ("consumes", Arrow::End, "Reads messages from a queue"),
    ("reads", Arrow::End, "Fetches stored data"),
];

const FLOW_NODES: [NodeSpec; 3] = [
    ("step", NoteColor::Blue, "A step of the process"),
    ("decision", NoteColor::Orange, "A question with two paths"),
    ("end", NoteColor::Green, "Ends the process"),
];

const FLOW_EDGES: [EdgeSpec; 3] = [
    ("goes to", Arrow::End, "Moves to the next step"),
    ("if yes", Arrow::End, "Path when the answer is yes"),
    ("if no", Arrow::End, "Path when the answer is no"),
];
