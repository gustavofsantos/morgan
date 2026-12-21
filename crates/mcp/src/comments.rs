//! The comment tools: commenting on a task, rewriting your comment and removing it. A comment is
//! Markdown, shown under the task as Linear shows comments; it wakes nobody.

use morgan_protocol::{Command, Kind};
use rmcp::model::{JsonObject, Tool};
use serde_json::json;

use crate::tools::{ToolError, destructive, id_of, schema, text, token_schema};

pub fn tools() -> Vec<Tool> {
    vec![
        Tool::new(
            "task_comment",
            "Comenta numa tarefa: o que você descobriu, decidiu ou precisa da pessoa, em Markdown. O \
             comentário aparece na página da tarefa, com o seu nome, e não acorda ninguém. Os \
             comentários vêm em read da tarefa. Use o token do taskboard.",
            schema(json!({
                "type": "object",
                "properties": {
                    "token": token_schema(),
                    "task": {"type": "string", "description": "morgan://task/<id>"},
                    "body": {"type": "string", "description": "Markdown, até 20000 caracteres"}
                },
                "required": ["token", "task", "body"]
            })),
        ),
        Tool::new(
            "task_comment_update",
            "Reescreve um comentário seu. Comentários da pessoa ou de outros agentes são recusados \
             com not_author.",
            schema(json!({
                "type": "object",
                "properties": {
                    "token": token_schema(),
                    "comment": {"type": "string", "description": "morgan://comment/<id>"},
                    "body": {"type": "string"}
                },
                "required": ["token", "comment", "body"]
            })),
        ),
        destructive(Tool::new(
            "task_comment_remove",
            "Remove um comentário seu. Comentários da pessoa ou de outros agentes são recusados com \
             not_author. A pessoa pode desfazer no app.",
            schema(json!({
                "type": "object",
                "properties": {
                    "token": token_schema(),
                    "comment": {"type": "string", "description": "morgan://comment/<id>"}
                },
                "required": ["token", "comment"]
            })),
        )),
    ]
}

/// The command of a comment tool, or `None` for any other tool.
pub fn command(name: &str, arguments: &JsonObject) -> Option<Result<Command, ToolError>> {
    match name {
        "task_comment" => Some(add(arguments)),
        "task_comment_update" => Some(update(arguments)),
        "task_comment_remove" => Some(remove(arguments)),
        _ => None,
    }
}

fn add(arguments: &JsonObject) -> Result<Command, ToolError> {
    Ok(Command::AddComment {
        task: id_of(arguments, "task", Kind::Task)?,
        body: text(arguments, "body")?.to_owned(),
    })
}

fn update(arguments: &JsonObject) -> Result<Command, ToolError> {
    Ok(Command::UpdateComment {
        comment: id_of(arguments, "comment", Kind::Comment)?,
        body: text(arguments, "body")?.to_owned(),
    })
}

fn remove(arguments: &JsonObject) -> Result<Command, ToolError> {
    Ok(Command::RemoveComment {
        comment: id_of(arguments, "comment", Kind::Comment)?,
    })
}
