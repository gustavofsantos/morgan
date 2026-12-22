//! The tools an agent sees. Names use `_`, not `.`: model APIs accept only letters, digits, `_`
//! and `-` in a tool name. Every item is named by its address; a bare id works too.

use std::sync::Arc;

use morgan_core::{Core, CoreError, Ctx};
use morgan_protocol::{Address, Command, ErrorCode, Kind, Layout, NoteColor, NoteInit, NotePatch};
use rmcp::model::{JsonObject, Tool, ToolAnnotations};
use serde_json::{Value, json};

use crate::place::below_last;

pub enum ToolError {
    Unknown(String),
    Failed(String),
    /// What the core refused, with its code, so a program (`morgan send`) can tell a missing
    /// mailbox from a wrong argument.
    Core(ErrorCode, String),
}

impl ToolError {
    /// The error's code and its message.
    pub(crate) fn parts(self) -> (ErrorCode, String) {
        match self {
            Self::Unknown(what) | Self::Failed(what) => (ErrorCode::Invalid, what),
            Self::Core(code, what) => (code, what),
        }
    }
}

impl From<CoreError> for ToolError {
    fn from(error: CoreError) -> Self {
        Self::Core(error.body().code, error.to_string())
    }
}

pub(crate) fn schema(value: Value) -> Arc<JsonObject> {
    Arc::new(value.as_object().cloned().unwrap_or_default())
}

fn read_only(tool: Tool) -> Tool {
    tool.with_annotations(ToolAnnotations::new().read_only(true))
}

pub(crate) fn destructive(tool: Tool) -> Tool {
    tool.with_annotations(ToolAnnotations::new().destructive(true))
}

const COLORS: [&str; 7] = [
    "yellow", "orange", "pink", "purple", "blue", "green", "white",
];

pub fn all() -> Vec<Tool> {
    let mut tools = reading();
    tools.extend(crate::diagrams::tools());
    tools.extend(writing());
    tools
}

fn reading() -> Vec<Tool> {
    vec![
        read_only(Tool::new(
            "read",
            "Reads an item by its address morgan://<kind>/<id>: a board (a whiteboard with notes and lines, or a taskboard with its statuses and tasks), a note (with its addenda, oldest first), a task (with its key, such as SUM-14, and where its agent stands), a line, an addendum, a change, an agent or a mailbox thread (with its messages).",
            schema(json!({
                "type": "object",
                "properties": {"uri": {"type": "string", "description": "morgan://board/<id>, morgan://note/<id>, morgan://task/<id>, …"}},
                "required": ["uri"]
            })),
        )),
        read_only(Tool::new(
            "boards_list",
            "Lists the boards, most recently used first.",
            schema(json!({"type": "object", "properties": {}})),
        )),
        read_only(Tool::new(
            "search",
            "Searches boards by title, notes by text and tasks by key, title and description. Finds what has all the words, ignoring case and accents. With board, that board's notes come first.",
            schema(json!({
                "type": "object",
                "properties": {
                    "query": {"type": "string"},
                    "board": {"type": "string", "description": "morgan://board/<id>"}
                },
                "required": ["query"]
            })),
        )),
    ]
}

/// The `token` argument of every tool that writes to a board.
pub(crate) fn token_schema() -> Value {
    json!({"type": "string", "description": "the board's write token, from token_acquire"})
}

fn writing() -> Vec<Tool> {
    let mut tools = crate::tokens::tools();
    tools.extend(board_writing());
    tools.extend(crate::tasks::tools());
    tools.extend(crate::addenda::tools());
    tools.extend(crate::comments::tools());
    tools.extend(crate::mail::tools());
    tools.extend(crate::requests::tools());
    tools
}

fn board_writing() -> Vec<Tool> {
    vec![
        Tool::new(
            "boards_create",
            "Creates a board. layout is whiteboard (free notes, the default) or taskboard (tasks in statuses, as in Linear).",
            schema(json!({
                "type": "object",
                "properties": {
                    "title": {"type": "string"},
                    "layout": {"type": "string", "enum": ["whiteboard", "taskboard"]}
                },
                "required": ["title"]
            })),
        ),
        Tool::new(
            "note_create",
            "Creates a note on a board. The text is Markdown, with ```mermaid and ```math blocks; the first line works as the title. Without x and y, the note goes below the others. The note shows in blue until the person edits it. Notes live only on whiteboards; on a taskboard, use task_create.",
            schema(json!({
                "type": "object",
                "properties": {
                    "token": token_schema(),
                    "board": {"type": "string", "description": "morgan://board/<id>"},
                    "text": {"type": "string"},
                    "color": {"type": "string", "enum": COLORS},
                    "x": {"type": "number"},
                    "y": {"type": "number"}
                },
                "required": ["token", "board", "text"]
            })),
        ),
        Tool::new(
            "note_update",
            "Changes a note: text, color, position or size. Whatever is not passed stays as it is. Addenda are not touched.",
            schema(json!({
                "type": "object",
                "properties": {
                    "token": token_schema(),
                    "note": {"type": "string", "description": "morgan://note/<id>"},
                    "text": {"type": "string"},
                    "color": {"type": "string", "enum": COLORS},
                    "x": {"type": "number"},
                    "y": {"type": "number"},
                    "w": {"type": "number"},
                    "h": {"type": "number"}
                },
                "required": ["token", "note"]
            })),
        ),
        Tool::new(
            "line_create",
            "Joins two notes of the same board with a line. Two notes have at most one line.",
            schema(json!({
                "type": "object",
                "properties": {
                    "token": token_schema(),
                    "from": {"type": "string", "description": "morgan://note/<id>"},
                    "to": {"type": "string", "description": "morgan://note/<id>"}
                },
                "required": ["token", "from", "to"]
            })),
        ),
        destructive(Tool::new(
            "archive",
            "Removes a board, a note, a task or a line. The person can undo it in the app. For an addendum, use note_remove_addendum.",
            schema(json!({
                "type": "object",
                "properties": {"token": token_schema(), "uri": {"type": "string"}},
                "required": ["token", "uri"]
            })),
        )),
    ]
}

pub(crate) fn text<'a>(arguments: &'a JsonObject, name: &str) -> Result<&'a str, ToolError> {
    arguments
        .get(name)
        .and_then(Value::as_str)
        .ok_or_else(|| ToolError::Failed(format!("the argument `{name}` is missing")))
}

fn number(arguments: &JsonObject, name: &str) -> Option<f64> {
    arguments.get(name).and_then(Value::as_f64)
}

/// The id in an address of the given kind, or a bare id.
pub(crate) fn id_of(arguments: &JsonObject, name: &str, kind: Kind) -> Result<String, ToolError> {
    id_in(text(arguments, name)?, kind)
}

pub(crate) fn id_in(value: &str, kind: Kind) -> Result<String, ToolError> {
    if !value.starts_with(morgan_protocol::SCHEME) {
        return Ok(value.to_owned());
    }
    let address: Address = value
        .parse()
        .map_err(|error: morgan_protocol::AddressError| ToolError::Failed(error.to_string()))?;
    if address.kind != kind {
        return Err(ToolError::Failed(format!(
            "`{value}` is not the address of a {}",
            kind.as_str()
        )));
    }
    Ok(address.id)
}

pub fn call(
    core: &mut Core,
    ctx: &Ctx,
    name: &str,
    arguments: &JsonObject,
) -> Result<Value, ToolError> {
    if let Some(result) = crate::tokens::call(core, ctx, name, arguments) {
        return result;
    }
    let ctx = &ctx.with_token(
        arguments
            .get("token")
            .and_then(Value::as_str)
            .map(str::to_owned),
    );
    if let Some(result) = crate::tasks::call(core, ctx, name, arguments) {
        return result;
    }
    if let Some(command) = crate::addenda::command(name, arguments) {
        return Ok(core.execute(ctx, command?)?);
    }
    if let Some(command) = crate::comments::command(name, arguments) {
        return Ok(core.execute(ctx, command?)?);
    }
    if let Some(result) = crate::diagrams::call(core, ctx, name, arguments) {
        return result;
    }
    if let Some(result) = crate::mail::call(core, ctx, name, arguments) {
        return result;
    }
    if let Some(result) = crate::requests::call(core, ctx, name, arguments) {
        return result;
    }
    let command = match name {
        "read" => Command::Read {
            uri: text(arguments, "uri")?.to_owned(),
        },
        "boards_list" => Command::ListBoards,
        "boards_create" => Command::CreateBoard {
            title: text(arguments, "title")?.to_owned(),
            layout: layout(arguments)?,
        },
        "search" => Command::Search {
            query: text(arguments, "query")?.to_owned(),
            board: optional_id(arguments, "board", Kind::Board)?,
        },
        "note_create" => note_create(core, ctx, arguments)?,
        "note_update" => Command::UpdateNote {
            note: id_of(arguments, "note", Kind::Note)?,
            patch: patch(arguments)?,
        },
        "line_create" => line_create(core, ctx, arguments)?,
        "archive" => Command::Archive {
            uri: text(arguments, "uri")?.to_owned(),
        },
        other => return Err(ToolError::Unknown(other.to_owned())),
    };
    Ok(core.execute(ctx, command)?)
}

fn optional_id(
    arguments: &JsonObject,
    name: &str,
    kind: Kind,
) -> Result<Option<String>, ToolError> {
    match arguments.get(name).and_then(Value::as_str) {
        None => Ok(None),
        Some(value) => id_in(value, kind).map(Some),
    }
}

fn note_create(core: &mut Core, ctx: &Ctx, arguments: &JsonObject) -> Result<Command, ToolError> {
    let board = id_of(arguments, "board", Kind::Board)?;
    let (x, y) = match (number(arguments, "x"), number(arguments, "y")) {
        (Some(x), Some(y)) => (x, y),
        _ => below_last(core, ctx, &board)?,
    };
    Ok(Command::CreateNote {
        board,
        note: NoteInit {
            text: text(arguments, "text")?.to_owned(),
            color: color(arguments)?,
            x,
            y,
            w: None,
            h: None,
        },
    })
}

/// A line's board is the board of its first note.
fn line_create(core: &mut Core, ctx: &Ctx, arguments: &JsonObject) -> Result<Command, ToolError> {
    let from = id_of(arguments, "from", Kind::Note)?;
    let to = id_of(arguments, "to", Kind::Note)?;
    let note = core.execute(
        ctx,
        Command::Read {
            uri: Address::note(&from),
        },
    )?;
    let board = note["boardId"].as_str().unwrap_or_default().to_owned();
    Ok(Command::CreateLine { board, from, to })
}

fn patch(arguments: &JsonObject) -> Result<NotePatch, ToolError> {
    Ok(NotePatch {
        text: arguments
            .get("text")
            .and_then(Value::as_str)
            .map(str::to_owned),
        color: color(arguments)?,
        x: number(arguments, "x"),
        y: number(arguments, "y"),
        w: number(arguments, "w"),
        h: number(arguments, "h"),
        z: None,
        ..NotePatch::default()
    })
}

fn color(arguments: &JsonObject) -> Result<Option<NoteColor>, ToolError> {
    arguments
        .get("color")
        .map(|value| {
            serde_json::from_value(value.clone())
                .map_err(|_| ToolError::Failed(format!("invalid color: {value}")))
        })
        .transpose()
}

fn layout(arguments: &JsonObject) -> Result<Layout, ToolError> {
    match arguments.get("layout").and_then(Value::as_str) {
        None | Some("whiteboard") => Ok(Layout::Whiteboard),
        Some("taskboard") => Ok(Layout::Taskboard),
        Some(other) => Err(ToolError::Failed(format!("invalid layout: {other}"))),
    }
}
