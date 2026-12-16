//! The addendum tools: adding dated information to a note, and removing what the agent added.

use morgan_protocol::{Command, Kind};
use rmcp::model::{JsonObject, Tool};
use serde_json::json;

use crate::tools::{ToolError, destructive, id_of, schema, text, token_schema};

pub fn tools() -> Vec<Tool> {
    vec![
        Tool::new(
            "note_add_addendum",
            "Acrescenta um adendo datado a uma nota: informação que chegou depois que a nota foi \
             escrita, como uma branch, um PR ou um resultado. Nunca muda o texto da nota; para isso \
             use note_update. Texto simples; endereços http(s) viram links. O adendo fica recolhido \
             até a pessoa abrir e não entra na busca.",
            schema(json!({
                "type": "object",
                "properties": {
                    "token": token_schema(),
                    "note": {"type": "string", "description": "morgan://note/<id>"},
                    "text": {"type": "string", "description": "texto simples, até 2000 caracteres"}
                },
                "required": ["token", "note", "text"]
            })),
        ),
        destructive(Tool::new(
            "note_remove_addendum",
            "Remove um adendo que você acrescentou. Adendos da pessoa ou de outros agentes são \
             recusados com not_author. A pessoa pode desfazer no app.",
            schema(json!({
                "type": "object",
                "properties": {
                    "token": token_schema(),
                    "addendum": {"type": "string", "description": "morgan://addendum/<id>"}
                },
                "required": ["token", "addendum"]
            })),
        )),
    ]
}

/// The command of an addendum tool, or `None` for any other tool.
pub fn command(name: &str, arguments: &JsonObject) -> Option<Result<Command, ToolError>> {
    match name {
        "note_add_addendum" => Some(add(arguments)),
        "note_remove_addendum" => Some(remove(arguments)),
        _ => None,
    }
}

fn add(arguments: &JsonObject) -> Result<Command, ToolError> {
    Ok(Command::AddAddendum {
        note: id_of(arguments, "note", Kind::Note)?,
        text: text(arguments, "text")?.to_owned(),
    })
}

fn remove(arguments: &JsonObject) -> Result<Command, ToolError> {
    Ok(Command::RemoveAddendum {
        addendum: id_of(arguments, "addendum", Kind::Addendum)?,
    })
}
