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
        "description": "person (a pessoa), none (ninguém), ou o agente: o nome da mailbox (billing-api) \
                        ou morgan://agent/<id>. Dar a tarefa a um agente manda a tarefa para a \
                        mailbox dele, o que começa uma execução."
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
        "Lista tarefas de taskboards, em ordem de status. Sem board, de todos os taskboards. \
             Filtra por status (id), category (backlog, unstarted, started, completed, canceled) \
             e assignee (person, none ou o agente).",
        schema(json!({
            "type": "object",
            "properties": {
                "board": {"type": "string", "description": "morgan://board/<id>"},
                "status": {"type": "string", "description": "o id do status"},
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
            "Cria uma tarefa num taskboard, no topo do status (o primeiro de backlog, se faltar). \
             title é uma linha; description é Markdown. Os status e seus ids vêm em read do quadro.",
            schema(json!({
                "type": "object",
                "properties": {
                    "token": token_schema(),
                    "board": {"type": "string", "description": "o taskboard, morgan://board/<id>"},
                    "title": {"type": "string"},
                    "description": {"type": "string"},
                    "status": {"type": "string", "description": "o id do status"},
                    "priority": {"type": "string", "enum": PRIORITIES},
                    "assignee": assignee_schema()
                },
                "required": ["token", "board", "title"]
            })),
        ),
        Tool::new(
            "task_update",
            "Muda o título, a descrição, a prioridade ou quem tem uma tarefa. O que não for passado \
             fica como está. Para mudar o status, use task_move.",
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
            "Move uma tarefa para um status (uma coluna do taskboard). Os status, seus ids e \
             categorias vêm em read do quadro. position é o lugar no status, 0 no topo (o padrão).",
            schema(json!({
                "type": "object",
                "properties": {
                    "token": token_schema(),
                    "task": {"type": "string", "description": "morgan://task/<id>"},
                    "status": {"type": "string", "description": "o id do status, como in-progress"},
                    "position": {"type": "integer", "minimum": 0}
                },
                "required": ["token", "task", "status"]
            })),
        ),
        Tool::new(
            "task_from_note",
            "Cria uma tarefa num taskboard a partir de uma nota de whiteboard: a primeira linha vira \
             o título e o resto a descrição. A nota fica onde está. Use o token do taskboard.",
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
                .ok_or_else(|| ToolError::Failed(format!("posição inválida: {value}")))?,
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
                    "prioridade inválida: {value}; use {}",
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
                "não há agente {value}; os agentes vêm em {}",
                Address::new(Kind::Agent, "<id>")
            ))
        })
}
