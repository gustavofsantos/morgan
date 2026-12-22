//! The tools that give out and take back write tokens.

use morgan_core::{Core, Ctx};
use morgan_protocol::Kind;
use rmcp::model::{JsonObject, Tool};
use serde_json::{Value, json};

use crate::tools::{ToolError, id_in, id_of, schema, text};

pub fn tools() -> Vec<Tool> {
    vec![
        Tool::new(
            "token_acquire",
            "Asks for a board's write token. Every tool that changes the board, its notes or lines needs this token. Several agents work on the same board at once: the token holds notes, not the board. It holds the notes asked for in notes, the ones you create and the ones you change; while it is active, no other agent writes on them or on lines attached to them. If another agent holds a requested note, nothing is held and the request is refused. Asking again for the same board's token returns the same token, also holding the new notes. The token expires after 10 minutes without use; each write renews it. Give the token back with token_release when the work is done.",
            schema(json!({
                "type": "object",
                "properties": {
                    "board": {"type": "string", "description": "morgan://board/<id>"},
                    "notes": {
                        "type": "array",
                        "items": {"type": "string"},
                        "description": "notes of the board to hold now, morgan://note/<id>"
                    }
                },
                "required": ["board"]
            })),
        ),
        Tool::new(
            "token_release",
            "Gives a write token back when the work is done, freeing the notes it held.",
            schema(json!({
                "type": "object",
                "properties": {"token": {"type": "string"}},
                "required": ["token"]
            })),
        ),
    ]
}

/// Runs a token tool, or gives `None` for any other tool.
pub fn call(
    core: &mut Core,
    ctx: &Ctx,
    name: &str,
    arguments: &JsonObject,
) -> Option<Result<Value, ToolError>> {
    match name {
        "token_acquire" => Some(acquire(core, ctx, arguments)),
        "token_release" => Some(release(core, ctx, arguments)),
        _ => None,
    }
}

fn acquire(core: &mut Core, ctx: &Ctx, arguments: &JsonObject) -> Result<Value, ToolError> {
    let board = id_of(arguments, "board", Kind::Board)?;
    let notes = match arguments.get("notes") {
        None | Some(Value::Null) => Vec::new(),
        Some(Value::Array(notes)) => notes
            .iter()
            .map(|note| id_in(note.as_str().unwrap_or_default(), Kind::Note))
            .collect::<Result<_, _>>()?,
        Some(_) => {
            return Err(ToolError::Failed(
                "`notes` is a list of note addresses".into(),
            ));
        }
    };
    let token = core.acquire_token(ctx, &board, &notes)?;
    Ok(serde_json::to_value(token).unwrap_or_default())
}

fn release(core: &mut Core, ctx: &Ctx, arguments: &JsonObject) -> Result<Value, ToolError> {
    core.release_token(ctx, text(arguments, "token")?);
    Ok(json!({"released": true}))
}
