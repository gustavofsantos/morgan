//! Board tools: read a board, create nodes, move them and connect them. They call the same
//! core API as the canvas.

use morgan_core::{
    Store,
    board::{Connection, NodeKind, OpenedBoard},
};
use rmcp::schemars;
use serde::{Deserialize, Serialize};

use crate::registry::{Tool, ToolContext, ToolError};

#[derive(Deserialize, schemars::JsonSchema)]
struct BoardArgs {
    /// Board UUID. Omit to use the board shown when the app launches.
    board_id: Option<String>,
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
    connections: Vec<ConnectionView>,
}

#[derive(Serialize, schemars::JsonSchema)]
struct NodeView {
    id: String,
    kind: &'static str,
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
    from_node: String,
    to_node: String,
    label: Option<String>,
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
            from_node,
            to_node,
            label,
        }
    }
}

#[derive(Serialize, schemars::JsonSchema)]
struct CreatedNode {
    board_id: String,
    node_id: String,
    content_id: String,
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
    let opened = open_board(cx.store, args.board_id.as_deref())?;
    let nodes = opened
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
                content_id: node.content_id,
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
        nodes,
        connections: opened
            .board
            .connections()
            .into_iter()
            .map(ConnectionView::from)
            .collect(),
    })
}

fn node_create(cx: &mut ToolContext<'_>, args: CreateNodeArgs) -> Result<CreatedNode, ToolError> {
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

fn postit_create(
    cx: &mut ToolContext<'_>,
    args: CreatePostitArgs,
) -> Result<CreatedNode, ToolError> {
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

fn open_board(store: &mut Store, board_id: Option<&str>) -> Result<OpenedBoard, ToolError> {
    Ok(match board_id {
        Some(id) => store.open_board(id),
        None => store.open_default_board(),
    }?)
}
