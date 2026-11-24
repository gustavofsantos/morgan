//! The todo list tools (#167): `todo.read`, `todo.add`, `todo.update` and `todo.create`.
//! A list is a `todo` content doc; its items are addressed by stable id, so an edit merges with a
//! person's concurrent one and a revert of the agent's turn undoes only the agent's changes.

use morgan_core::board::{Content, NodeKind};
use morgan_core::todo::FieldEdit;
use morgan_core::{Error, Result};
use rmcp::schemars;
use serde::{Deserialize, Serialize};
use serde_json::Map;

use crate::board::{CreatedNode, op_board_id, open_board};
use crate::board_op;
use crate::registry::{Tool, ToolContext, ToolError};

#[derive(Deserialize, schemars::JsonSchema)]
pub(crate) struct TodoArgs {
    /// The todo list's content id (`content_id` of its node in `board.read`).
    todo_id: String,
}

#[derive(Deserialize, schemars::JsonSchema)]
pub(crate) struct AddArgs {
    todo_id: String,
    /// Texts of the new items, added in this order.
    items: Vec<String>,
    /// Add them after this item id; the end of the list when absent.
    after: Option<String>,
}

#[derive(Deserialize, schemars::JsonSchema)]
pub(crate) struct UpdateArgs {
    todo_id: String,
    /// The item to change (from `todo.read`).
    id: String,
    /// New text for the item.
    text: Option<String>,
    /// Tick (true) or untick (false) the item.
    checked: Option<bool>,
    /// New 0-based position in the list.
    order: Option<usize>,
    /// A due date such as `2026-12-01`; an empty string clears it.
    due: Option<String>,
    /// Who the item is for; an empty string clears it.
    assignee: Option<String>,
    /// Remove the item from the list (it can be restored by reverting).
    #[serde(default)]
    remove: bool,
}

#[derive(Deserialize, schemars::JsonSchema)]
pub(crate) struct CreateArgs {
    /// The board; the default board when absent.
    board_id: Option<String>,
    x: f64,
    y: f64,
    /// The list's title.
    title: String,
    /// Texts of the first items.
    #[serde(default)]
    items: Vec<String>,
}

#[derive(Serialize, schemars::JsonSchema)]
pub(crate) struct TodoView {
    todo_id: String,
    title: String,
    done: usize,
    total: usize,
    items: Vec<ItemView>,
}

#[derive(Serialize, schemars::JsonSchema)]
struct ItemView {
    id: String,
    text: String,
    checked: bool,
    /// When it was ticked, in ms since the epoch.
    #[serde(skip_serializing_if = "Option::is_none")]
    checked_at: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    due: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    assignee: Option<String>,
}

impl TodoView {
    fn of(content: &Content) -> Self {
        let (done, total) = content.todo_progress();
        Self {
            todo_id: content.id().to_owned(),
            title: content.title(),
            done,
            total,
            items: content
                .todo_items()
                .into_iter()
                .map(|item| ItemView {
                    id: item.id,
                    text: item.text,
                    checked: item.checked,
                    checked_at: item.checked_at,
                    due: item.due,
                    assignee: item.assignee,
                })
                .collect(),
        }
    }
}

pub(crate) fn register(tools: &mut Vec<Tool>) {
    tools.push(Tool::new(
        "todo.read",
        "Read a todo list: its title, progress and items with their ids, text and state",
        todo_read,
    ));
    tools.push(Tool::new(
        "todo.add",
        "Add items to a todo list, at the end or after a given item",
        todo_add,
    ));
    tools.push(Tool::new(
        "todo.update",
        "Change one item of a todo list: its text, tick, position, due date or assignee, or remove it",
        todo_update,
    ));
    tools.push(Tool::new(
        "todo.create",
        "Create a todo list on a board with a title and optional first items",
        todo_create,
    ));
}

fn todo_read(cx: &mut ToolContext<'_>, args: TodoArgs) -> std::result::Result<TodoView, ToolError> {
    Ok(TodoView::of(&cx.store.open_todo(&args.todo_id)?))
}

fn todo_add(cx: &mut ToolContext<'_>, args: AddArgs) -> std::result::Result<TodoView, ToolError> {
    let (_, content) = cx.store.edit_todo(&args.todo_id, None, |content| {
        let mut after = match args.after.clone() {
            Some(id) => Some(id),
            None => content.todo_items().last().map(|item| item.id.clone()),
        };
        for text in &args.items {
            after = Some(content.add_todo_item(after.as_deref(), text)?);
        }
        Ok(())
    })?;
    Ok(TodoView::of(&content))
}

fn todo_update(
    cx: &mut ToolContext<'_>,
    args: UpdateArgs,
) -> std::result::Result<TodoView, ToolError> {
    let (_, content) = cx.store.edit_todo(&args.todo_id.clone(), None, |content| {
        apply_update(content, &args)
    })?;
    Ok(TodoView::of(&content))
}

/// An empty string clears a field; absent leaves it.
fn field_edit(value: &Option<String>) -> FieldEdit {
    match value.as_deref() {
        None => FieldEdit::Keep,
        Some("") => FieldEdit::Clear,
        Some(text) => FieldEdit::Set(text.to_owned()),
    }
}

fn apply_update(content: &mut Content, args: &UpdateArgs) -> Result<()> {
    let id = args.id.as_str();
    if args.remove {
        return content.archive_todo_item(id);
    }
    if let Some(text) = &args.text {
        content.set_todo_text(id, text)?;
    }
    if let Some(checked) = args.checked {
        content.set_todo_checked(id, checked)?;
    }
    content.set_todo_fields(id, &field_edit(&args.due), &field_edit(&args.assignee))?;
    if let Some(position) = args.order {
        let others: Vec<String> = content
            .todo_items()
            .into_iter()
            .map(|item| item.id)
            .filter(|other| other != id)
            .collect();
        if position > others.len() {
            return Err(Error::InvalidBoardEdit(format!(
                "order {position} is past the end of the list ({} other items)",
                others.len()
            )));
        }
        let after = position.checked_sub(1).map(|index| others[index].as_str());
        content.move_todo_item(id, after)?;
    }
    Ok(())
}

fn todo_create(
    cx: &mut ToolContext<'_>,
    args: CreateArgs,
) -> std::result::Result<CreatedNode, ToolError> {
    let created = if let Some(board_id) = op_board_id(cx, args.board_id.as_deref())? {
        let fields = Map::from_iter([
            ("kind".to_owned(), "todo".into()),
            ("x".to_owned(), args.x.into()),
            ("y".to_owned(), args.y.into()),
        ]);
        let (node_id, content_id) =
            board_op::create_node(cx, &board_id, fields, Some(args.title.clone()))?;
        CreatedNode {
            board_id,
            node_id,
            content_id,
        }
    } else {
        let mut opened = open_board(cx.store, args.board_id.as_deref())?;
        let (node_id, content_id) =
            opened.create_node(NodeKind::Todo, &args.title, args.x, args.y)?;
        cx.store.save(&mut opened)?;
        CreatedNode {
            board_id: opened.board.id().to_owned(),
            node_id,
            content_id,
        }
    };
    if !args.items.is_empty() {
        cx.store.edit_todo(&created.content_id, None, |content| {
            let mut after = None;
            for text in &args.items {
                after = Some(content.add_todo_item(after.as_deref(), text)?);
            }
            Ok(())
        })?;
    }
    Ok(created)
}
