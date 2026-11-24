//! Board tools: read a board, create nodes, move them and connect them. They call the same
//! core API as the canvas.

use std::collections::BTreeMap;

use morgan_core::board_log::region::{Area, Region};
use morgan_core::{
    Store,
    board::{Connection, NodeKind, OpenedBoard},
};
use rmcp::schemars;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::board_op::{self, ItemView};
use crate::components::{component_tools, shown_content_id};
use crate::registry::{Tool, ToolContext, ToolError};

/// A rectangle in world coordinates.
#[derive(Deserialize, schemars::JsonSchema)]
struct RegionArg {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct BoardArgs {
    /// Board UUID. Omit to use the board shown when the app launches.
    board_id: Option<String>,
    /// Read only the items that overlap this rectangle. Use it on large boards.
    region: Option<RegionArg>,
    /// Read only the items inside this frame (the frame included).
    frame_id: Option<String>,
    /// Read the board as it was at this seq (a `board.history` entry's `seq_last`) instead of
    /// now. Document and post-it text is always the current text.
    at_seq: Option<i64>,
}

impl BoardArgs {
    fn area(&self) -> Area {
        match (&self.region, &self.frame_id) {
            (Some(r), _) => Area::Rect(Region {
                x: r.x,
                y: r.y,
                w: r.w,
                h: r.h,
            }),
            (None, Some(frame)) => Area::Frame(frame.clone()),
            (None, None) => Area::All,
        }
    }
}

#[derive(Deserialize, schemars::JsonSchema)]
#[serde(rename_all = "lowercase")]
enum NewNodeKind {
    Doc,
    Postit,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct CreateNodeArgs {
    /// Board UUID. Omit to use the board shown when the app launches.
    board_id: Option<String>,
    /// Kind of new content. Required unless `content_id` is given; with it, must match the
    /// content's kind when present.
    kind: Option<NewNodeKind>,
    /// Horizontal world coordinate.
    x: f64,
    /// Vertical world coordinate.
    y: f64,
    /// An optional title for a document or initial text for a post-it. Not with `content_id`.
    text: Option<String>,
    /// An existing document to place (from `knowledge.search`). The node points at the same
    /// document, never a copy, so edits show on every board it sits on. Notes cannot be placed.
    content_id: Option<String>,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct CreatePostitArgs {
    /// Board UUID. Omit to use the board shown when the app launches.
    board_id: Option<String>,
    /// Horizontal world coordinate.
    x: f64,
    /// Vertical world coordinate.
    y: f64,
    text: String,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct PromotePostitArgs {
    /// Board UUID. Omit to use the board shown when the app launches.
    board_id: Option<String>,
    node_id: String,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct MoveNodeArgs {
    /// Board UUID. Omit to use the board shown when the app launches.
    board_id: Option<String>,
    node_id: String,
    /// New horizontal world coordinate.
    x: f64,
    /// New vertical world coordinate.
    y: f64,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct CreateConnectionArgs {
    /// Board UUID. Omit to use the board shown when the app launches.
    board_id: Option<String>,
    from_node: String,
    to_node: String,
    label: Option<String>,
}

#[derive(Serialize, schemars::JsonSchema)]
struct BoardView {
    board_id: String,
    title: String,
    nodes: Vec<NodeView>,
    /// For each node kind on the board, the tools that act on its content (`doc.*` for a
    /// document, `postit.*` for a post-it), besides the board and item tools.
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    kind_tools: BTreeMap<&'static str, Vec<&'static str>>,
    connections: Vec<ConnectionView>,
    /// Shapes, text, frames and groups (boards on the new engine only).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    items: Vec<ItemView>,
    /// Set when the board is too large to list without a region.
    #[serde(skip_serializing_if = "Option::is_none")]
    note: Option<String>,
}

/// The tools of each kind in `nodes` that has any.
fn kind_tools(nodes: &[NodeView]) -> BTreeMap<&'static str, Vec<&'static str>> {
    nodes
        .iter()
        .filter_map(|node| component_tools(node.kind))
        .filter(|entry| !entry.tools.is_empty())
        .map(|entry| (entry.kind.as_str(), entry.tools.to_vec()))
        .collect()
}

#[derive(Serialize, schemars::JsonSchema)]
struct NodeView {
    id: String,
    kind: &'static str,
    /// Absent for a terminal (#180).
    #[serde(skip_serializing_if = "String::is_empty")]
    content_id: String,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    z: String,
    mode: &'static str,
    /// The title for a document, or the full text for a post-it.
    text: String,
}

#[derive(Serialize, schemars::JsonSchema)]
struct ConnectionView {
    id: String,
    /// The item the `from` end is bound to; absent for a free end.
    #[serde(skip_serializing_if = "Option::is_none")]
    from_node: Option<String>,
    /// The item the `to` end is bound to; absent for a free end.
    #[serde(skip_serializing_if = "Option::is_none")]
    to_node: Option<String>,
    label: Option<String>,
    /// The connector's other fields (new board engine only): `from` and `to` as stored (`{ id,
    /// anchor? }` or a free `{ x, y }`), `routing`, `arrows`, `label_at`, `bend`, `style`.
    #[serde(skip_serializing_if = "Map::is_empty")]
    fields: Map<String, Value>,
}

impl From<Connection> for ConnectionView {
    fn from(connection: Connection) -> Self {
        let Connection {
            id,
            from_node,
            to_node,
            label,
        } = connection;
        Self {
            id,
            from_node: Some(from_node),
            to_node: Some(to_node),
            label,
            fields: Map::new(),
        }
    }
}

#[derive(Serialize, schemars::JsonSchema)]
pub(crate) struct CreatedNode {
    pub(crate) board_id: String,
    pub(crate) node_id: String,
    pub(crate) content_id: String,
}

#[derive(Serialize, schemars::JsonSchema)]
struct MovedNode {
    board_id: String,
    node_id: String,
}

#[derive(Serialize, schemars::JsonSchema)]
struct PromotedPostit {
    board_id: String,
    node_id: String,
    content_id: String,
}

#[derive(Serialize, schemars::JsonSchema)]
struct CreatedConnection {
    board_id: String,
    connection_id: String,
}

pub(crate) fn register(tools: &mut Vec<Tool>) {
    tools.push(Tool::new(
        "board.read",
        "Read a Morgan board with its active nodes and connections",
        board_read,
    ));
    tools.push(Tool::new(
        "node.create",
        "Create a document or post-it node with new content, or place an existing document (content_id from knowledge.search) on a board as another node pointing at the same document. Notes (post-its) live on one board and cannot be placed",
        node_create,
    ));
    tools.push(Tool::new(
        "postit.create",
        "Create a post-it node with the given text",
        postit_create,
    ));
    tools.push(Tool::new(
        "postit.promote",
        "Promote a post-it to a document in place; every board placement keeps the same content id",
        postit_promote,
    ));
    tools.push(Tool::new(
        "node.move",
        "Move a node to the given world coordinates",
        node_move,
    ));
    tools.push(Tool::new(
        "connection.create",
        "Connect two nodes on the same board",
        connection_create,
    ));
}

fn board_read(cx: &mut ToolContext<'_>, args: BoardArgs) -> Result<BoardView, ToolError> {
    if let Some(board_id) = op_board_id(cx, args.board_id.as_deref())? {
        return op_board_read(cx, board_id, &args.area(), args.at_seq);
    }
    if args.at_seq.is_some() {
        return Err(ToolError::invalid(
            "this board has no history yet; open it in Morgan once to move it onto the board log",
        ));
    }
    let opened = open_board(cx.store, args.board_id.as_deref())?;
    let nodes: Vec<NodeView> = opened
        .board
        .nodes()
        .into_iter()
        .map(|node| {
            let text = opened
                .contents
                .get(&node.content_id)
                .map(|content| content.text())
                .unwrap_or_default();
            NodeView {
                id: node.id,
                kind: node.kind.as_str(),
                content_id: shown_content_id(node.kind.as_str(), node.content_id),
                x: node.x,
                y: node.y,
                w: node.w,
                h: node.h,
                z: node.z,
                mode: node.mode.as_str(),
                text,
            }
        })
        .collect();
    Ok(BoardView {
        board_id: opened.board.id().to_owned(),
        title: opened.board.title(),
        kind_tools: kind_tools(&nodes),
        nodes,
        connections: opened
            .board
            .connections()
            .into_iter()
            .map(ConnectionView::from)
            .collect(),
        items: Vec::new(),
        note: None,
    })
}

/// The board's id when its records live in the op log; `None` for an Automerge board.
pub(crate) fn op_board_id(
    cx: &mut ToolContext<'_>,
    board_id: Option<&str>,
) -> Result<Option<String>, ToolError> {
    let board_id = match board_id {
        Some(id) => id.to_owned(),
        None => cx.store.default_board()?,
    };
    Ok(cx.store.board_on_op_log(&board_id)?.then_some(board_id))
}

fn op_board_read(
    cx: &mut ToolContext<'_>,
    board_id: String,
    area: &Area,
    at_seq: Option<i64>,
) -> Result<BoardView, ToolError> {
    let read = board_op::read(cx, &board_id, area, at_seq)?;
    let title = cx
        .store
        .board_record_at(&board_id, at_seq)?
        .and_then(|record| {
            record
                .get("title")
                .and_then(|t| t.as_str())
                .map(str::to_owned)
        })
        .unwrap_or_default();
    let nodes: Vec<NodeView> = read
        .nodes
        .into_iter()
        .map(|(id, record, text)| op_node_view(id, &record, text))
        .collect();
    let connections = read
        .connectors
        .into_iter()
        .map(|(id, record)| op_connection_view(id, record))
        .collect();
    Ok(BoardView {
        board_id,
        title,
        kind_tools: kind_tools(&nodes),
        nodes,
        connections,
        items: read.items,
        note: read.note,
    })
}

/// What `board.read` says of a connector on the op log: the items its ends are bound to, its
/// label, and its fields as stored (ends with anchors, routing, arrows).
fn op_connection_view(id: String, record: morgan_core::board_log::Record) -> ConnectionView {
    const SHOWN: &[&str] = &[
        "from", "to", "routing", "arrows", "label_at", "bend", "style",
    ];
    let bound = |end: &str| Some(board_op::end_id(&record, end)).filter(|id| !id.is_empty());
    ConnectionView {
        from_node: bound("from"),
        to_node: bound("to"),
        label: record
            .get("label")
            .and_then(|l| l.as_str())
            .map(str::to_owned),
        fields: record
            .iter()
            .filter(|(field, _)| SHOWN.contains(&field.as_str()))
            .map(|(field, value)| (field.clone(), value.clone()))
            .collect(),
        id,
    }
}

fn op_node_view(id: String, record: &morgan_core::board_log::Record, text: String) -> NodeView {
    let field = |name: &str| {
        record
            .get(name)
            .and_then(|v| v.as_str())
            .unwrap_or_default()
            .to_owned()
    };
    let (x, y, w, h) = board_op::node_box(record);
    let kind =
        morgan_core::components::component(&field("kind")).map_or("unknown", |spec| spec.name);
    let mode = if field("mode") == "expanded" {
        "expanded"
    } else {
        "minimized"
    };
    NodeView {
        id,
        kind,
        content_id: shown_content_id(kind, field("content_id")),
        x,
        y,
        w,
        h,
        z: field("z"),
        mode,
        text,
    }
}

fn node_create(cx: &mut ToolContext<'_>, args: CreateNodeArgs) -> Result<CreatedNode, ToolError> {
    if let Some(board_id) = op_board_id(cx, args.board_id.as_deref())? {
        return op_node_create(cx, board_id, args);
    }
    let kind = args.kind.map(|kind| match kind {
        NewNodeKind::Doc => NodeKind::Doc,
        NewNodeKind::Postit => NodeKind::PostIt,
    });
    let Some(content_id) = args.content_id else {
        let kind =
            kind.ok_or_else(|| ToolError::invalid("give kind for new content, or content_id"))?;
        let text = args.text.as_deref().unwrap_or_default();
        return create_node(
            cx.store,
            args.board_id.as_deref(),
            kind,
            text,
            args.x,
            args.y,
        );
    };
    if args.text.is_some() {
        return Err(ToolError::invalid(
            "text is for new content; edit placed content with its own tools",
        ));
    }
    let board_id = match args.board_id {
        Some(id) => id,
        None => cx.store.open_default_board()?.board.id().to_owned(),
    };
    let kind_of_content = cx
        .store
        .library()?
        .into_iter()
        .find(|item| item.content_id == content_id)
        .map(|item| item.kind);
    if let (Some(kind), Some(found)) = (kind, kind_of_content.as_deref())
        && kind.as_str() != found
    {
        return Err(ToolError::InvalidParams(format!(
            "content {content_id} is a {found}, not a {}",
            kind.as_str()
        )));
    }
    let placed = cx
        .store
        .place_content(&board_id, &content_id, Some((args.x, args.y)))?;
    Ok(CreatedNode {
        board_id: placed.board_id,
        node_id: placed.node_id,
        content_id: placed.content_id,
    })
}

fn op_node_create(
    cx: &mut ToolContext<'_>,
    board_id: String,
    args: CreateNodeArgs,
) -> Result<CreatedNode, ToolError> {
    let mut fields = serde_json::Map::new();
    fields.insert("x".to_owned(), args.x.into());
    fields.insert("y".to_owned(), args.y.into());
    if let Some(kind) = args.kind {
        let kind = match kind {
            NewNodeKind::Doc => "doc",
            NewNodeKind::Postit => "postit",
        };
        fields.insert("kind".to_owned(), kind.into());
    }
    if args.content_id.is_some() && args.text.is_some() {
        return Err(ToolError::invalid(
            "text is for new content; edit placed content with its own tools",
        ));
    }
    match args.content_id {
        Some(content_id) => {
            fields.insert("content_id".to_owned(), content_id.into());
        }
        None if !fields.contains_key("kind") => {
            return Err(ToolError::invalid(
                "give kind for new content, or content_id",
            ));
        }
        None => {}
    }
    let (node_id, content_id) = board_op::create_node(cx, &board_id, fields, args.text)?;
    Ok(CreatedNode {
        board_id,
        node_id,
        content_id,
    })
}

fn postit_create(
    cx: &mut ToolContext<'_>,
    args: CreatePostitArgs,
) -> Result<CreatedNode, ToolError> {
    if let Some(board_id) = op_board_id(cx, args.board_id.as_deref())? {
        let fields = serde_json::Map::from_iter([
            ("kind".to_owned(), "postit".into()),
            ("x".to_owned(), args.x.into()),
            ("y".to_owned(), args.y.into()),
        ]);
        let (node_id, content_id) = board_op::create_node(cx, &board_id, fields, Some(args.text))?;
        return Ok(CreatedNode {
            board_id,
            node_id,
            content_id,
        });
    }
    create_node(
        cx.store,
        args.board_id.as_deref(),
        NodeKind::PostIt,
        &args.text,
        args.x,
        args.y,
    )
}

fn postit_promote(
    cx: &mut ToolContext<'_>,
    args: PromotePostitArgs,
) -> Result<PromotedPostit, ToolError> {
    if let Some(board_id) = op_board_id(cx, args.board_id.as_deref())? {
        let content_id = board_op::postit_content(cx, &board_id, &args.node_id)?;
        cx.store.promote_postit(&content_id)?;
        return Ok(PromotedPostit {
            board_id,
            node_id: args.node_id,
            content_id,
        });
    }
    let opened = open_board(cx.store, args.board_id.as_deref())?;
    let node = opened
        .board
        .nodes()
        .into_iter()
        .find(|node| node.id == args.node_id)
        .ok_or_else(|| ToolError::invalid("post-it node is missing"))?;
    if node.kind != NodeKind::PostIt {
        return Err(ToolError::invalid("node is not a post-it"));
    }
    let content_id = node.content_id;
    let board_id = opened.board.id().to_owned();
    cx.store.promote_postit(&content_id)?;
    Ok(PromotedPostit {
        board_id,
        node_id: args.node_id,
        content_id,
    })
}

fn node_move(cx: &mut ToolContext<'_>, args: MoveNodeArgs) -> Result<MovedNode, ToolError> {
    if let Some(board_id) = op_board_id(cx, args.board_id.as_deref())? {
        board_op::move_node(cx, &board_id, &args.node_id, (args.x, args.y))?;
        return Ok(MovedNode {
            board_id,
            node_id: args.node_id,
        });
    }
    let mut opened = open_board(cx.store, args.board_id.as_deref())?;
    opened.board.move_node(&args.node_id, args.x, args.y)?;
    cx.store.save(&mut opened)?;
    Ok(MovedNode {
        board_id: opened.board.id().to_owned(),
        node_id: args.node_id,
    })
}

fn connection_create(
    cx: &mut ToolContext<'_>,
    args: CreateConnectionArgs,
) -> Result<CreatedConnection, ToolError> {
    if let Some(board_id) = op_board_id(cx, args.board_id.as_deref())? {
        let ends = (args.from_node.as_str(), args.to_node.as_str());
        let connection_id = board_op::connect(cx, &board_id, ends, args.label.as_deref())?;
        return Ok(CreatedConnection {
            board_id,
            connection_id,
        });
    }
    let mut opened = open_board(cx.store, args.board_id.as_deref())?;
    let connection_id =
        opened
            .board
            .add_connection(&args.from_node, &args.to_node, args.label.as_deref())?;
    cx.store.save(&mut opened)?;
    Ok(CreatedConnection {
        board_id: opened.board.id().to_owned(),
        connection_id,
    })
}

#[expect(
    clippy::too_many_arguments,
    reason = "legacy: over the complexity limit; shrink it, never grow it"
)]
fn create_node(
    store: &mut Store,
    board_id: Option<&str>,
    kind: NodeKind,
    text: &str,
    x: f64,
    y: f64,
) -> Result<CreatedNode, ToolError> {
    let mut opened = open_board(store, board_id)?;
    let (node_id, content_id) = opened.create_node(kind, text, x, y)?;
    store.save(&mut opened)?;
    Ok(CreatedNode {
        board_id: opened.board.id().to_owned(),
        node_id,
        content_id,
    })
}

pub(crate) fn open_board(
    store: &mut Store,
    board_id: Option<&str>,
) -> Result<OpenedBoard, ToolError> {
    Ok(match board_id {
        Some(id) => store.open_board(id),
        None => store.open_default_board(),
    }?)
}
