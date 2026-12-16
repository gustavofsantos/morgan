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
    NoteColor::Graphite,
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
    ("pessoa", NoteColor::Yellow, "Quem usa o sistema"),
    (
        "serviço",
        NoteColor::Blue,
        "Processo nosso que roda e responde",
    ),
    ("banco", NoteColor::Purple, "Onde os dados ficam guardados"),
    (
        "fila",
        NoteColor::Pink,
        "Mensagens esperando quem as consuma",
    ),
    (
        "sistema externo",
        NoteColor::Graphite,
        "Sistema de outra empresa",
    ),
];

const ARCHITECTURE_EDGES: [EdgeSpec; 6] = [
    ("usa", Arrow::End, "Pessoa usa uma tela"),
    ("chama", Arrow::End, "Pede algo e espera resposta"),
    ("escreve", Arrow::End, "Grava dados"),
    ("publica", Arrow::End, "Põe mensagem numa fila"),
    ("consome", Arrow::End, "Lê mensagens de uma fila"),
    ("lê", Arrow::End, "Busca dados guardados"),
];

const FLOW_NODES: [NodeSpec; 3] = [
    ("etapa", NoteColor::Blue, "Passo do processo"),
    ("decisão", NoteColor::Orange, "Pergunta com dois caminhos"),
    ("fim", NoteColor::Green, "Termina o processo"),
];

const FLOW_EDGES: [EdgeSpec; 3] = [
    ("segue para", Arrow::End, "Passa ao próximo passo"),
    ("se sim", Arrow::End, "Caminho quando a resposta é sim"),
    ("se não", Arrow::End, "Caminho quando a resposta é não"),
];
