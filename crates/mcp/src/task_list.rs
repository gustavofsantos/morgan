//! `task_list`: the tasks of one taskboard or of all, filtered, in a short form an agent can scan.

use morgan_core::{Core, Ctx};
use morgan_protocol::{Address, Assignee, BoardContent, Command, Kind, Layout, Status, Task};
use rmcp::model::JsonObject;
use serde_json::{Value, json};

use crate::tasks::assignee;
use crate::tools::{ToolError, id_in};

/// What the filters ask for.
struct Filter {
    status: Option<String>,
    category: Option<String>,
    assignee: Option<Option<Assignee>>,
}

pub fn list(core: &mut Core, ctx: &Ctx, arguments: &JsonObject) -> Result<Value, ToolError> {
    let filter = Filter {
        status: word(arguments, "status"),
        category: word(arguments, "category"),
        assignee: assignee(core, ctx, arguments)?,
    };
    let mut found = Vec::new();
    for board in boards(core, ctx, arguments)? {
        let item = core.execute(
            ctx,
            Command::Read {
                uri: Address::board(&board),
            },
        )?;
        let content: BoardContent = serde_json::from_value(strip_kind(item))
            .map_err(|error| ToolError::Failed(format!("unreadable board: {error}")))?;
        for task in &content.tasks {
            let status = content.board.statuses.iter().find(|s| s.id == task.status);
            if filter.keeps(task, status) {
                found.push(row(&content, task, status));
            }
        }
    }
    Ok(json!({ "tasks": found }))
}

impl Filter {
    fn keeps(&self, task: &Task, status: Option<&Status>) -> bool {
        let category = status.map(category_word);
        self.status.as_ref().is_none_or(|id| *id == task.status)
            && self
                .category
                .as_deref()
                .is_none_or(|wanted| Some(wanted) == category.as_deref())
            && self
                .assignee
                .as_ref()
                .is_none_or(|wanted| *wanted == task.assignee)
    }
}

/// The taskboards to look at: the one asked for, or every live taskboard.
fn boards(core: &mut Core, ctx: &Ctx, arguments: &JsonObject) -> Result<Vec<String>, ToolError> {
    if let Some(board) = arguments.get("board").and_then(Value::as_str) {
        return Ok(vec![id_in(board, Kind::Board)?]);
    }
    let boards = core.execute(ctx, Command::ListBoards)?;
    Ok(boards
        .as_array()
        .into_iter()
        .flatten()
        .filter(|board| board["layout"] == json!(Layout::Taskboard))
        .filter_map(|board| board["id"].as_str().map(str::to_owned))
        .collect())
}

fn row(content: &BoardContent, task: &Task, status: Option<&Status>) -> Value {
    json!({
        "key": task.key,
        "address": task.address,
        "title": task.title,
        "status": task.status,
        "statusName": status.map(|s| s.name.clone()),
        "category": status.map(category_word),
        "priority": task.priority,
        "assignee": task.assignee,
        "run": task.run,
        "board": content.board.address,
        "boardTitle": content.board.title,
    })
}

fn category_word(status: &Status) -> String {
    serde_json::to_value(status.category)
        .ok()
        .and_then(|value| value.as_str().map(str::to_owned))
        .unwrap_or_default()
}

/// `read` answers an item tagged with its kind; the board's content is the rest.
fn strip_kind(mut item: Value) -> Value {
    if let Some(fields) = item.as_object_mut() {
        fields.remove("kind");
    }
    item
}

fn word(arguments: &JsonObject, name: &str) -> Option<String> {
    arguments
        .get(name)
        .and_then(Value::as_str)
        .map(str::to_owned)
}
