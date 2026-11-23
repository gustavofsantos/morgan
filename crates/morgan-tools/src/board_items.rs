//! Board item tools (#150): create, update and archive many items in one call, each call one
//! attributed batch that Revert turn undoes as a unit. They act on boards whose records live in
//! the op log; every whiteboard feature extends them with its own item type.

use morgan_core::board_log::{ItemUpdate, NewItem};
use rmcp::schemars;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::registry::{Tool, ToolContext, ToolError};

/// Item fields by type (all coordinates are world pixels; `z` is a fractional order key, set
/// on top when omitted):
/// - every item: `x`, `y`, `w`, `h`, `rotation` (radians), `z`, `parent` (frame or group id),
///   `locked`, `archived_at` (ms, or null to restore).
/// - `node` (a document or post-it): `kind` (`doc` | `postit`) for new content with `text` as
///   its title or note text; or `content_id` of an existing document to place it again. `x`, `y`
///   required; `w`, `h`, `mode` (`minimized` | `expanded`) default from the kind.
/// - `connector`: `from` and `to`, each bound to any item, `{ "id": <item id>, "anchor"? }` or
///   `{ "item": <index into this call's items>, "anchor"? }`, or free at a point `{ "x", "y" }`.
///   `anchor` is `top`, `right`, `bottom`, `left`, `center` or a relative point `{ x, y }` (0 to
///   1 across the item's box); without one the end takes the side facing the other end.
///   Optional: `label`; `label_at` (0 to 1 along the line, 0.5 default); `routing` (`straight`
///   default, `elbow`, `curved`); `arrows` `{ from?, to? }` each `none`, `arrow`, `triangle`,
///   `dot` or `diamond` (`none` default); `bend` (an elbow's middle segment offset, world px);
///   `style` with a shape's stroke keys (`stroke`, `stroke_width`, `dash`, `opacity`). A bound end
///   follows its item when it moves or resizes.
/// - `shape` (a diagram shape): `x`, `y` required. `shape` is its type (`rectangle` default,
///   `rounded`, `ellipse`, `diamond`, `triangle`, `parallelogram`, `cylinder`, `sticky`); `w`, `h`
///   default from the type. `text` (here or beside `fields`) is the text inside it. `style` is an
///   object of: `fill` (`none` or a palette name), `stroke` (a palette name), `stroke_width` (1,
///   2, 4 or 6), `dash` (`solid` | `dashed` | `dotted`), `opacity` (0.1 to 1). Palette names:
///   neutral, grey, blue, teal, green, yellow, orange, red, purple.
/// - `text` (words on the board, #157): `x`, `y` required, and `text` beside `fields` (plain,
///   one paragraph per line) or `blocks` (rich text): a list of `{ type: paragraph | bullet |
///   ordered | check, checked?, runs: [{ text, marks? }] }`, marks being `bold`, `italic`,
///   `strike`, `code`, `{ link: url }` or `{ color: palette name }`. `size` is the font size
///   (6 to 400 world px, 16 default), `align` `left` | `center` | `right`. Give `w` to wrap the
///   text at that width (`wrap: true`); without it the item grows with its text.
/// - `frame`, `group`: `x`, `y`, `w`, `h` required; their own fields arrive with their features.
#[derive(Deserialize, schemars::JsonSchema)]
struct ItemArg {
    /// `node`, `connector`, `shape`, `text`, `frame` or `group`.
    #[serde(rename = "type")]
    item_type: String,
    /// The item's fields, by type (see the tool description).
    #[serde(default)]
    fields: Map<String, Value>,
    /// Title of a new document, or text of a new post-it (a `node` with new content), the text
    /// inside a `shape`, or the plain text of a `text` item (one paragraph per line).
    text: Option<String>,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct CreateArgs {
    /// Board UUID. Omit to use the board shown when the app launches.
    board_id: Option<String>,
    items: Vec<ItemArg>,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct UpdateArg {
    id: String,
    /// Fields to set; `null` unsets an optional field. `kind` and `content_id` cannot change.
    fields: Map<String, Value>,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct UpdateArgs {
    /// Board UUID. Omit to use the board shown when the app launches.
    board_id: Option<String>,
    updates: Vec<UpdateArg>,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct ArchiveArgs {
    /// Board UUID. Omit to use the board shown when the app launches.
    board_id: Option<String>,
    ids: Vec<String>,
}

#[derive(Serialize, schemars::JsonSchema)]
struct Created {
    board_id: String,
    /// The new items' ids, in the order given.
    ids: Vec<String>,
}

#[derive(Serialize, schemars::JsonSchema)]
struct Updated {
    board_id: String,
    updated: usize,
}

#[derive(Serialize, schemars::JsonSchema)]
struct Archived {
    board_id: String,
    /// Every id archived: the ones given plus connectors bound to them.
    ids: Vec<String>,
}

pub(crate) fn register(tools: &mut Vec<Tool>) {
    tools.push(Tool::new(
        "board.items.create",
        "Create many board items in one undoable step: document and post-it nodes, connectors between items (bind to an item of the same call with { item: index }), and other item types. Fields per type: every item has x, y, w, h, rotation, z, parent, locked; node takes kind (doc | postit) plus text for new content, or content_id to place an existing document; connector takes from and to ({ id, anchor? } | { item, anchor? } | a free { x, y }; anchor is top | right | bottom | left | center | a relative { x, y } from 0 to 1), label, label_at (0 to 1), routing (straight | elbow | curved), arrows { from?, to? } (none | arrow | triangle | dot | diamond), bend, style { stroke, stroke_width, dash, opacity }, and any item can be an end; shape takes shape (rectangle | rounded | ellipse | diamond | triangle | parallelogram | cylinder | sticky), text and style { fill, stroke, stroke_width, dash, opacity }, with w and h defaulting from the type; text takes text (plain) or blocks (rich: [{ type: paragraph | bullet | ordered | check, checked?, runs: [{ text, marks?: bold | italic | strike | code | { link } | { color } }] }]), size, align (left | center | right), and w to wrap at a width. Writes nothing if any item is invalid, and says which item and field",
        create,
    ));
    tools.push(Tool::new(
        "board.items.update",
        "Set fields on many board items in one undoable step (move, resize, restyle or retext a shape or a text item, relabel, rebind or free a connector end, change its routing or arrows, lock, reorder with z). kind and content_id cannot change. Writes nothing if any update is invalid",
        update,
    ));
    tools.push(Tool::new(
        "board.items.archive",
        "Archive board items in one undoable step; connectors bound to them are archived too. Nothing is deleted: a document node's document stays in the library, and archived_at: null restores an item through board.items.update",
        archive,
    ));
}

/// The board a call acts on; it must be on the op log.
pub(crate) fn op_board(
    cx: &mut ToolContext<'_>,
    board_id: Option<String>,
) -> Result<String, ToolError> {
    let board_id = match board_id {
        Some(id) => id,
        None => cx.store.default_board()?,
    };
    if !cx.store.board_on_op_log(&board_id)? {
        return Err(ToolError::invalid(format!(
            "board {board_id} has not moved to the new board engine yet; use node.create, node.move and connection.create"
        )));
    }
    Ok(board_id)
}

fn create(cx: &mut ToolContext<'_>, args: CreateArgs) -> Result<Created, ToolError> {
    let board_id = op_board(cx, args.board_id)?;
    let items: Vec<NewItem> = args
        .items
        .into_iter()
        .map(|item| NewItem {
            record_type: item.item_type,
            fields: item.fields,
            text: item.text,
        })
        .collect();
    if items.is_empty() {
        return Err(ToolError::invalid("items is empty"));
    }
    let ids = cx.store.create_items(&board_id, &items)?;
    Ok(Created { board_id, ids })
}

fn update(cx: &mut ToolContext<'_>, args: UpdateArgs) -> Result<Updated, ToolError> {
    let board_id = op_board(cx, args.board_id)?;
    let updates: Vec<ItemUpdate> = args
        .updates
        .into_iter()
        .map(|update| ItemUpdate {
            id: update.id,
            fields: update.fields,
        })
        .collect();
    if updates.is_empty() {
        return Err(ToolError::invalid("updates is empty"));
    }
    cx.store.update_items(&board_id, &updates)?;
    Ok(Updated {
        board_id,
        updated: updates.len(),
    })
}

fn archive(cx: &mut ToolContext<'_>, args: ArchiveArgs) -> Result<Archived, ToolError> {
    let board_id = op_board(cx, args.board_id)?;
    if args.ids.is_empty() {
        return Err(ToolError::invalid("ids is empty"));
    }
    let ids = cx.store.archive_items(&board_id, &args.ids)?;
    Ok(Archived { board_id, ids })
}
