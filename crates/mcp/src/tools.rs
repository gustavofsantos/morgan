//! The tools an agent sees. Names use `_`, not `.`: model APIs accept only letters, digits, `_`
//! and `-` in a tool name.

use std::sync::Arc;

use morgan_core::{Core, CoreError, Ctx};
use morgan_protocol::{Command, Layout};
use rmcp::model::{JsonObject, Tool, ToolAnnotations};
use serde_json::{Value, json};

pub enum ToolError {
    Unknown(String),
    Failed(String),
}

impl From<CoreError> for ToolError {
    fn from(error: CoreError) -> Self {
        Self::Failed(error.to_string())
    }
}

fn schema(value: Value) -> Arc<JsonObject> {
    Arc::new(value.as_object().cloned().unwrap_or_default())
}

fn read_only(tool: Tool) -> Tool {
    tool.with_annotations(ToolAnnotations::new().read_only(true))
}

pub fn all() -> Vec<Tool> {
    vec![
        read_only(Tool::new(
            "read",
            "Lê um item pelo endereço morgan://<tipo>/<id>: um quadro (com notas e linhas), \
             uma nota, uma linha ou uma mudança.",
            schema(json!({
                "type": "object",
                "properties": {"uri": {"type": "string", "description": "morgan://board/<id>, morgan://note/<id>, …"}},
                "required": ["uri"]
            })),
        )),
        read_only(Tool::new(
            "boards_list",
            "Lista os quadros, os usados mais recentemente primeiro.",
            schema(json!({"type": "object", "properties": {}})),
        )),
        Tool::new(
            "boards_create",
            "Cria um quadro. layout é whiteboard (notas livres, o padrão) ou taskboard (colunas).",
            schema(json!({
                "type": "object",
                "properties": {
                    "title": {"type": "string"},
                    "layout": {"type": "string", "enum": ["whiteboard", "taskboard"]}
                },
                "required": ["title"]
            })),
        ),
    ]
}

fn text<'a>(arguments: &'a JsonObject, name: &str) -> Result<&'a str, ToolError> {
    arguments
        .get(name)
        .and_then(Value::as_str)
        .ok_or_else(|| ToolError::Failed(format!("falta o argumento `{name}`")))
}

pub fn call(
    core: &mut Core,
    ctx: &Ctx,
    name: &str,
    arguments: &JsonObject,
) -> Result<Value, ToolError> {
    let command = match name {
        "read" => Command::Read {
            uri: text(arguments, "uri")?.to_owned(),
        },
        "boards_list" => Command::ListBoards,
        "boards_create" => Command::CreateBoard {
            title: text(arguments, "title")?.to_owned(),
            layout: layout(arguments)?,
        },
        other => return Err(ToolError::Unknown(other.to_owned())),
    };
    Ok(core.execute(ctx, command)?)
}

fn layout(arguments: &JsonObject) -> Result<Layout, ToolError> {
    match arguments.get("layout").and_then(Value::as_str) {
        None | Some("whiteboard") => Ok(Layout::Whiteboard),
        Some("taskboard") => Ok(Layout::Taskboard),
        Some(other) => Err(ToolError::Failed(format!("layout inválido: {other}"))),
    }
}
