//! The addendum tools: adding dated information to a note, and removing what the agent added.

use morgan_protocol::{Command, Kind};
use rmcp::model::{JsonObject, Tool};
use serde_json::json;

use crate::tools::{ToolError, destructive, id_of, schema, text, token_schema};

pub fn tools() -> Vec<Tool> {
    vec![
        Tool::new(
            "note_add_addendum",
            "Adds a dated addendum to a note: information that arrived after the note was written, such as a branch, a PR or a result. It never changes the note's text; use note_update for that. Plain text; http(s) addresses become links. The addendum stays collapsed until the person opens it and is not searched.",
            schema(json!({
                "type": "object",
                "properties": {
                    "token": token_schema(),
                    "note": {"type": "string", "description": "morgan://note/<id>"},
                    "text": {"type": "string", "description": "plain text, up to 2000 characters"}
                },
                "required": ["token", "note", "text"]
            })),
        ),
        destructive(Tool::new(
            "note_remove_addendum",
            "Removes an addendum you added. Addenda by the person or by other agents are refused with not_author. The person can undo it in the app.",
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
