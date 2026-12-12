//! The taskboard tools: moving a card between columns and sending a note to a taskboard.

use morgan_protocol::{Command, Kind};
use rmcp::model::{JsonObject, Tool};
use serde_json::{Value, json};

use crate::tools::{ToolError, id_of, schema, text, token_schema};

pub fn tools() -> Vec<Tool> {
    vec![
        Tool::new(
            "note_move",
            "Move um cartão de um taskboard para uma coluna. As colunas e seus ids vêm em read do \
             quadro. position é o lugar na coluna, 0 no topo (o padrão).",
            schema(json!({
                "type": "object",
                "properties": {
                    "token": token_schema(),
                    "note": {"type": "string", "description": "morgan://note/<id>"},
                    "column": {"type": "string", "description": "o id da coluna, como maybe ou done"},
                    "position": {"type": "integer", "minimum": 0}
                },
                "required": ["token", "note", "column"]
            })),
        ),
        Tool::new(
            "note_send",
            "Tira uma nota do whiteboard e põe no topo da primeira coluna de um taskboard, numa só \
             mudança. As linhas da nota saem junto; a pessoa pode desfazer tudo de uma vez. Use o \
             token do whiteboard; a nota e suas linhas não podem estar seguradas por outro agente.",
            schema(json!({
                "type": "object",
                "properties": {
                    "token": token_schema(),
                    "note": {"type": "string", "description": "morgan://note/<id>"},
                    "board": {"type": "string", "description": "o taskboard, morgan://board/<id>"}
                },
                "required": ["token", "note", "board"]
            })),
        ),
    ]
}

/// The command of a taskboard tool, or `None` for any other tool.
pub fn command(name: &str, arguments: &JsonObject) -> Option<Result<Command, ToolError>> {
    match name {
        "note_move" => Some(move_note(arguments)),
        "note_send" => Some(send_note(arguments)),
        _ => None,
    }
}

fn move_note(arguments: &JsonObject) -> Result<Command, ToolError> {
    let index = match arguments.get("position") {
        None | Some(Value::Null) => None,
        Some(value) => Some(
            value
                .as_u64()
                .and_then(|index| u32::try_from(index).ok())
                .ok_or_else(|| ToolError::Failed(format!("posição inválida: {value}")))?,
        ),
    };
    Ok(Command::MoveNote {
        note: id_of(arguments, "note", Kind::Note)?,
        column: text(arguments, "column")?.to_owned(),
        index,
    })
}

fn send_note(arguments: &JsonObject) -> Result<Command, ToolError> {
    Ok(Command::SendNote {
        note: id_of(arguments, "note", Kind::Note)?,
        board: id_of(arguments, "board", Kind::Board)?,
    })
}
