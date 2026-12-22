//! The taskboard tools: listing, creating, changing and moving tasks, and making a task from a
//! whiteboard note. A task is its own item, morgan://task/<id>, shown by a key like SUM-14.

use morgan_core::{Core, Ctx};
use morgan_protocol::{Address, Assignee, Command, Kind, Priority, TaskInit, TaskPatch};
use rmcp::model::{JsonObject, Tool, ToolAnnotations};
use serde_json::{Value, json};

use crate::tools::{ToolError, id_in, id_of, schema, text, token_schema};

const PRIORITIES: [&str; 5] = ["none", "urgent", "high", "medium", "low"];
const CATEGORIES: [&str; 5] = ["backlog", "unstarted", "started", "completed", "canceled"];

fn assignee_schema() -> Value {
    json!({
        "type": "string",
        "description": "person, none (nobody), or the agent: the mailbox name (billing-api) or morgan://agent/<id>. Giving a task to an agent sends it to that agent's mailbox, which starts a run."
    })
}

pub fn tools() -> Vec<Tool> {
    let mut tools = vec![listing()];
    tools.extend(writing());
    tools
}

fn listing() -> Tool {
    Tool::new(
        "task_list",
        "Lists taskboard tasks, in status order. Without board, from every taskboard. Filters by status (id), category (backlog, unstarted, started, completed, canceled) and assignee (person, none or the agent).",
        schema(json!({
            "type": "object",
            "properties": {
                "board": {"type": "string", "description": "morgan://board/<id>"},
                "status": {"type": "string", "description": "the status id"},
                "category": {"type": "string", "enum": CATEGORIES},
                "assignee": assignee_schema()
            }
        })),
    )
    .with_annotations(ToolAnnotations::new().read_only(true))
}

fn writing() -> Vec<Tool> {
    vec![
        Tool::new(
            "task_create",
            "Creates a task on a taskboard, at the top of the status (the first backlog one if missing). title is one line; description is Markdown. Statuses and their ids come in read of the board.",
            schema(json!({
                "type": "object",
                "properties": {
                    "token": token_schema(),
                    "board": {"type": "string", "description": "the taskboard, morgan://board/<id>"},
                    "title": {"type": "string"},
                    "description": {"type": "string"},
                    "status": {"type": "string", "description": "the status id"},
                    "priority": {"type": "string", "enum": PRIORITIES},
                    "assignee": assignee_schema()
                },
                "required": ["token", "board", "title"]
            })),
        ),
        Tool::new(
            "task_update",
            "Changes a task's title, description, priority or assignee. Whatever is not passed stays as it is. To change the status, use task_move.",
            schema(json!({
                "type": "object",
                "properties": {
                    "token": token_schema(),
                    "task": {"type": "string", "description": "morgan://task/<id>"},
                    "title": {"type": "string"},
                    "description": {"type": "string"},
                    "priority": {"type": "string", "enum": PRIORITIES},
                    "assignee": assignee_schema()
                },
                "required": ["token", "task"]
            })),
        ),
        Tool::new(
            "task_move",
            "Moves a task to a status (a column of the taskboard). Statuses, their ids and categories come in read of the board. position is the place in the status, 0 at the top (the default).",
            schema(json!({
                "type": "object",
                "properties": {
                    "token": token_schema(),
                    "task": {"type": "string", "description": "morgan://task/<id>"},
                    "status": {"type": "string", "description": "the status id, such as in-progress"},
                    "position": {"type": "integer", "minimum": 0}
                },
                "required": ["token", "task", "status"]
            })),
        ),
        Tool::new(
            "task_from_note",
            "Creates a task on a taskboard from a whiteboard note: the first line becomes the title and the rest the description. The note stays where it is. Use the taskboard's token.",
            schema(json!({
                "type": "object",
                "properties": {
                    "token": token_schema(),
                    "note": {"type": "string", "description": "morgan://note/<id>"},
                    "board": {"type": "string", "description": "the taskboard, morgan://board/<id>"}
                },
                "required": ["token", "note", "board"]
            })),
        ),
    ]
}

/// The result of a task tool, or `None` for any other tool.
pub fn call(
    core: &mut Core,
    ctx: &Ctx,
    name: &str,
    arguments: &JsonObject,
) -> Option<Result<Value, ToolError>> {
    let command = match name {
        "task_list" => return Some(crate::task_list::list(core, ctx, arguments)),
        "task_create" => create(core, ctx, arguments),
        "task_update" => update(core, ctx, arguments),
        "task_move" => move_task(arguments),
        "task_from_note" => from_note(arguments),
        _ => return None,
    };
    Some(command.and_then(|command| Ok(core.execute(ctx, command)?)))
}

fn create(core: &mut Core, ctx: &Ctx, arguments: &JsonObject) -> Result<Command, ToolError> {
    Ok(Command::CreateTask {
        board: id_of(arguments, "board", Kind::Board)?,
        task: TaskInit {
            title: text(arguments, "title")?.to_owned(),
            description: words(arguments, "description"),
            status: words(arguments, "status"),
            priority: priority(arguments)?,
            assignee: assignee(core, ctx, arguments)?.flatten(),
        },
    })
}

fn update(core: &mut Core, ctx: &Ctx, arguments: &JsonObject) -> Result<Command, ToolError> {
    Ok(Command::UpdateTask {
        task: id_of(arguments, "task", Kind::Task)?,
        patch: TaskPatch {
            title: words(arguments, "title"),
            description: words(arguments, "description"),
            priority: priority(arguments)?,
            assignee: assignee(core, ctx, arguments)?,
        },
    })
}

fn move_task(arguments: &JsonObject) -> Result<Command, ToolError> {
    let index = match arguments.get("position") {
        None | Some(Value::Null) => None,
        Some(value) => Some(
            value
                .as_u64()
                .and_then(|index| u32::try_from(index).ok())
                .ok_or_else(|| ToolError::Failed(format!("invalid position: {value}")))?,
        ),
    };
    Ok(Command::MoveTask {
        task: id_of(arguments, "task", Kind::Task)?,
        status: text(arguments, "status")?.to_owned(),
        index,
    })
}

fn from_note(arguments: &JsonObject) -> Result<Command, ToolError> {
    Ok(Command::CreateTaskFromNote {
        note: id_of(arguments, "note", Kind::Note)?,
        board: id_of(arguments, "board", Kind::Board)?,
    })
}

fn words(arguments: &JsonObject, name: &str) -> Option<String> {
    arguments
        .get(name)
        .and_then(Value::as_str)
        .map(str::to_owned)
}

fn priority(arguments: &JsonObject) -> Result<Option<Priority>, ToolError> {
    arguments
        .get("priority")
        .map(|value| {
            serde_json::from_value(value.clone()).map_err(|_| {
                ToolError::Failed(format!(
                    "invalid priority: {value}; use {}",
                    PRIORITIES.join(", ")
                ))
            })
        })
        .transpose()
}

/// The `assignee` argument: absent, nobody (`Some(None)`), the person or an agent.
pub(crate) fn assignee(
    core: &mut Core,
    ctx: &Ctx,
    arguments: &JsonObject,
) -> Result<Option<Option<Assignee>>, ToolError> {
    let Some(value) = arguments.get("assignee").and_then(Value::as_str) else {
        return Ok(None);
    };
    Ok(Some(match value.trim() {
        "none" | "" => None,
        "person" | "me" => Some(Assignee::Person),
        agent => Some(Assignee::Agent {
            id: agent_id(core, ctx, agent)?,
        }),
    }))
}

/// An agent's id from its address, id or mailbox name (with or without `#`).
pub(crate) fn agent_id(core: &mut Core, ctx: &Ctx, value: &str) -> Result<String, ToolError> {
    if value.starts_with(morgan_protocol::SCHEME) {
        return id_in(value, Kind::Agent);
    }
    let name = value.trim_start_matches('#');
    let agents = core.execute(ctx, Command::ListAgents)?;
    agents
        .as_array()
        .into_iter()
        .flatten()
        .find(|agent| {
            agent["mailbox"].as_str() == Some(name)
                || agent["id"].as_str() == Some(name)
                || agent["name"].as_str() == Some(name)
        })
        .and_then(|agent| agent["id"].as_str())
        .map(str::to_owned)
        .ok_or_else(|| {
            ToolError::Failed(format!(
                "there is no agent {value}; agents are listed in {}",
                Address::new(Kind::Agent, "<id>")
            ))
        })
}
