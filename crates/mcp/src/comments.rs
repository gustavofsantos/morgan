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
            "Comments on a task: what you found, decided or need from the person, in Markdown. The comment shows on the task's page under your name and wakes nobody. Comments come in read of the task. Use the taskboard's token.",
            schema(json!({
                "type": "object",
                "properties": {
                    "token": token_schema(),
                    "task": {"type": "string", "description": "morgan://task/<id>"},
                    "body": {"type": "string", "description": "Markdown, up to 20000 characters"}
                },
                "required": ["token", "task", "body"]
            })),
        ),
        Tool::new(
            "task_comment_update",
            "Rewrites a comment of yours. Comments by the person or by other agents are refused with not_author.",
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
            "Removes a comment of yours. Comments by the person or by other agents are refused with not_author. The person can undo it in the app.",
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
