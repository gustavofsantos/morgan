//! `morgan mcp`: the MCP server Claude Code spawns over stdio.
//! It reuses `morgan-core`, so a tool call changes data the same way the app does.

use std::sync::{Mutex, MutexGuard};

use morgan_core::{
    Error, Store,
    board::{Board, Connection, NodeKind, OpenedBoard},
};
use rmcp::{
    ErrorData, ServerHandler, ServiceExt,
    handler::server::wrapper::{Json, Parameters},
    schemars, tool, tool_handler, tool_router,
};
use serde::{Deserialize, Serialize};

use crate::doc_presence::{DocPresence, PublishPresence};
use crate::mcp_boards::{
    BoardIdArgs, BoardInfo, BoardList, CreateBoardArgs, ListedBoard, PinBoardArgs, RenameBoardArgs,
};
use crate::mcp_doc::{CommentArgs, Commented, DocArgs, DocView, PatchArgs, ReplyArgs, ResolveArgs};
use crate::mcp_settings::{SettingsUpdateArgs, SettingsView};
use crate::mcp_tags::TagView;

pub struct MorganMcp {
    store: Mutex<Store>,
}

#[derive(Serialize, schemars::JsonSchema)]
pub struct Health {
    version: String,
    store_path: String,
    journal_mode: String,
    schema_version: i64,
}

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

#[derive(Serialize, schemars::JsonSchema)]
struct PresenceList {
    cursors: Vec<DocPresence>,
}

#[tool_router]
impl MorganMcp {
    #[tool(description = "Report the Morgan version and the state of its local store")]
    fn health(&self) -> Result<Json<Health>, ErrorData> {
        traced("health", || {
            let status = self.store()?.status().map_err(tool_error)?;
            Ok(Json(Health {
                version: morgan_core::VERSION.to_owned(),
                store_path: status.path.display().to_string(),
                journal_mode: status.journal_mode,
                schema_version: status.schema_version,
            }))
        })
    }

    #[tool(
        name = "doc.read",
        description = "Read the active blocks and revision heads of a document by content ID"
    )]
    fn doc_read(&self, Parameters(args): Parameters<DocArgs>) -> Result<Json<DocView>, ErrorData> {
        traced("doc.read", || {
            let content = self.store()?.open_doc(&args.doc_id).map_err(tool_error)?;
            DocView::from_content(content).map(Json).map_err(tool_error)
        })
    }

    #[tool(
        name = "doc.patch",
        description = "Apply an atomic batch of ID-addressed document edits at base_heads and merge newer work"
    )]
    fn doc_patch(
        &self,
        Parameters(args): Parameters<PatchArgs>,
    ) -> Result<Json<DocView>, ErrorData> {
        traced("doc.patch", || {
            let author = args
                .author
                .as_deref()
                .map(str::trim)
                .filter(|name| !name.is_empty())
                .unwrap_or("Agent");
            let (_, content) = self
                .store()?
                .edit_doc(&args.doc_id, Some(&args.base_heads), |content| {
                    args.ops
                        .into_iter()
                        .try_for_each(|op| op.apply(content, author))
                })
                .map_err(tool_error)?;
            DocView::from_content(content).map(Json).map_err(tool_error)
        })
    }

    #[tool(
        name = "doc.comment",
        description = "Start a comment thread on a document, block, or exact quote"
    )]
    fn doc_comment(
        &self,
        Parameters(args): Parameters<CommentArgs>,
    ) -> Result<Json<Commented>, ErrorData> {
        traced("doc.comment", || {
            let doc_id = args.anchor.document.clone();
            let mut store = self.store()?;
            let (thread_id, _) = store
                .edit_doc(&doc_id, None, |content| {
                    let (anchor, context) = args.anchor.capture(content);
                    content.create_thread(anchor, context, &args.body)
                })
                .map_err(tool_error)?;
            Ok(Json(Commented { thread_id }))
        })
    }

    #[tool(
        name = "doc.reply",
        description = "Append a message to a document comment thread"
    )]
    fn doc_reply(
        &self,
        Parameters(args): Parameters<ReplyArgs>,
    ) -> Result<Json<Commented>, ErrorData> {
        traced("doc.reply", || {
            let mut store = self.store()?;
            store
                .edit_doc(&args.doc_id, None, |content| {
                    content.reply_thread(&args.thread_id, &args.body)
                })
                .map_err(tool_error)?;
            Ok(Json(Commented {
                thread_id: args.thread_id,
            }))
        })
    }

    #[tool(
        name = "doc.resolve",
        description = "Resolve or reopen a document comment thread"
    )]
    fn doc_resolve(
        &self,
        Parameters(args): Parameters<ResolveArgs>,
    ) -> Result<Json<Commented>, ErrorData> {
        traced("doc.resolve", || {
            let mut store = self.store()?;
            store
                .edit_doc(&args.doc_id, None, |content| {
                    content.resolve_thread(&args.thread_id, args.resolved)
                })
                .map_err(tool_error)?;
            Ok(Json(Commented {
                thread_id: args.thread_id,
            }))
        })
    }

    #[tool(
        name = "doc.presence",
        description = "Read active cursors and selections on a document; entries expire after five seconds"
    )]
    fn doc_presence(
        &self,
        Parameters(args): Parameters<DocArgs>,
    ) -> Result<Json<PresenceList>, ErrorData> {
        traced("doc.presence", || {
            let cursors = self.store()?.presence(&args.doc_id).map_err(tool_error)?;
            Ok(Json(PresenceList {
                cursors: cursors.into_iter().map(DocPresence::from).collect(),
            }))
        })
    }

    #[tool(
        name = "doc.set_presence",
        description = "Report your cursor or selection for five seconds. Refresh while actively editing."
    )]
    fn doc_set_presence(
        &self,
        Parameters(args): Parameters<PublishPresence>,
    ) -> Result<Json<PresenceList>, ErrorData> {
        traced("doc.set_presence", || {
            let cursor = args.into();
            let store = self.store()?;
            store.put_presence(&cursor).map_err(tool_error)?;
            let cursors = store.presence(&cursor.doc_id).map_err(tool_error)?;
            Ok(Json(PresenceList {
                cursors: cursors.into_iter().map(DocPresence::from).collect(),
            }))
        })
    }

    #[tool(
        name = "board.read",
        description = "Read a Morgan board with its active nodes and connections"
    )]
    fn board_read(
        &self,
        Parameters(args): Parameters<BoardArgs>,
    ) -> Result<Json<BoardView>, ErrorData> {
        traced("board.read", || {
            let opened = {
                let mut store = self.store()?;
                open_board(&mut store, args.board_id.as_deref())?
            };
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
            Ok(Json(BoardView {
                board_id: opened.board.id().to_owned(),
                title: opened.board.title(),
                nodes,
                connections: opened
                    .board
                    .connections()
                    .into_iter()
                    .map(ConnectionView::from)
                    .collect(),
            }))
        })
    }

    #[tool(
        name = "node.create",
        description = "Create a document or post-it node with new content, or place an existing document (content_id from knowledge.search) on a board as another node pointing at the same document. Notes (post-its) live on one board and cannot be placed"
    )]
    fn node_create(
        &self,
        Parameters(args): Parameters<CreateNodeArgs>,
    ) -> Result<Json<CreatedNode>, ErrorData> {
        traced("node.create", || {
            let kind = args.kind.map(|kind| match kind {
                NewNodeKind::Doc => NodeKind::Doc,
                NewNodeKind::Postit => NodeKind::PostIt,
            });
            let Some(content_id) = args.content_id else {
                let kind = kind.ok_or_else(|| {
                    ErrorData::invalid_params("give kind for new content, or content_id", None)
                })?;
                let text = args.text.as_deref().unwrap_or_default();
                return self.create_node(args.board_id.as_deref(), kind, text, args.x, args.y);
            };
            if args.text.is_some() {
                return Err(ErrorData::invalid_params(
                    "text is for new content; edit placed content with its own tools",
                    None,
                ));
            }
            let mut store = self.store()?;
            let board_id = match args.board_id {
                Some(id) => id,
                None => store
                    .open_default_board()
                    .map_err(tool_error)?
                    .board
                    .id()
                    .to_owned(),
            };
            let kind_of_content = store
                .library()
                .map_err(tool_error)?
                .into_iter()
                .find(|item| item.content_id == content_id)
                .map(|item| item.kind);
            if let (Some(kind), Some(found)) = (kind, kind_of_content.as_deref())
                && kind.as_str() != found
            {
                return Err(ErrorData::invalid_params(
                    format!("content {content_id} is a {found}, not a {}", kind.as_str()),
                    None,
                ));
            }
            let placed = store
                .place_content(&board_id, &content_id, Some((args.x, args.y)))
                .map_err(tool_error)?;
            Ok(Json(CreatedNode {
                board_id: placed.board_id,
                node_id: placed.node_id,
                content_id: placed.content_id,
            }))
        })
    }

    #[tool(
        name = "postit.create",
        description = "Create a post-it node with the given text"
    )]
    fn postit_create(
        &self,
        Parameters(args): Parameters<CreatePostitArgs>,
    ) -> Result<Json<CreatedNode>, ErrorData> {
        traced("postit.create", || {
            self.create_node(
                args.board_id.as_deref(),
                NodeKind::PostIt,
                &args.text,
                args.x,
                args.y,
            )
        })
    }

    #[tool(
        name = "postit.promote",
        description = "Promote a post-it to a document in place; every board placement keeps the same content id"
    )]
    fn postit_promote(
        &self,
        Parameters(args): Parameters<PromotePostitArgs>,
    ) -> Result<Json<PromotedPostit>, ErrorData> {
        traced("postit.promote", || {
            let mut store = self.store()?;
            let opened = open_board(&mut store, args.board_id.as_deref())?;
            let node = opened
                .board
                .nodes()
                .into_iter()
                .find(|node| node.id == args.node_id)
                .ok_or_else(|| ErrorData::invalid_params("post-it node is missing", None))?;
            if node.kind != NodeKind::PostIt {
                return Err(ErrorData::invalid_params("node is not a post-it", None));
            }
            let content_id = node.content_id;
            let board_id = opened.board.id().to_owned();
            store.promote_postit(&content_id).map_err(tool_error)?;
            Ok(Json(PromotedPostit {
                board_id,
                node_id: args.node_id,
                content_id,
            }))
        })
    }

    #[tool(
        name = "node.move",
        description = "Move a node to the given world coordinates"
    )]
    fn node_move(
        &self,
        Parameters(args): Parameters<MoveNodeArgs>,
    ) -> Result<Json<MovedNode>, ErrorData> {
        traced("node.move", || {
            let mut store = self.store()?;
            let mut opened = open_board(&mut store, args.board_id.as_deref())?;
            opened
                .board
                .move_node(&args.node_id, args.x, args.y)
                .map_err(tool_error)?;
            store.save(&mut opened).map_err(tool_error)?;
            Ok(Json(MovedNode {
                board_id: opened.board.id().to_owned(),
                node_id: args.node_id,
            }))
        })
    }

    #[tool(
        name = "connection.create",
        description = "Connect two nodes on the same board"
    )]
    fn connection_create(
        &self,
        Parameters(args): Parameters<CreateConnectionArgs>,
    ) -> Result<Json<CreatedConnection>, ErrorData> {
        traced("connection.create", || {
            let mut store = self.store()?;
            let mut opened = open_board(&mut store, args.board_id.as_deref())?;
            let connection_id = opened
                .board
                .add_connection(&args.from_node, &args.to_node, args.label.as_deref())
                .map_err(tool_error)?;
            store.save(&mut opened).map_err(tool_error)?;
            Ok(Json(CreatedConnection {
                board_id: opened.board.id().to_owned(),
                connection_id,
            }))
        })
    }

    #[tool(
        name = "boards.list",
        description = "List every board with its title, pinned and archived state, tags, node count and last change time"
    )]
    fn boards_list(&self) -> Result<Json<BoardList>, ErrorData> {
        traced("boards.list", || {
            let mut store = self.store()?;
            let boards = store.list_boards().map_err(tool_error)?;
            let mut tags: std::collections::HashMap<String, Vec<TagView>> =
                std::collections::HashMap::new();
            for tag in store.item_tags().map_err(tool_error)? {
                tags.entry(tag.target_id.clone())
                    .or_default()
                    .push(TagView::from(tag));
            }
            Ok(Json(BoardList {
                boards: boards
                    .into_iter()
                    .map(|summary| ListedBoard {
                        tags: tags.remove(&summary.id).unwrap_or_default(),
                        board: BoardInfo::from(summary),
                    })
                    .collect(),
            }))
        })
    }

    #[tool(
        name = "boards.create",
        description = "Create an empty board. Pass its board_id to board tools to work on it; the app keeps showing the board the person has open"
    )]
    fn boards_create(
        &self,
        Parameters(args): Parameters<CreateBoardArgs>,
    ) -> Result<Json<BoardInfo>, ErrorData> {
        traced("boards.create", || {
            let title = args.title.as_deref().unwrap_or("Untitled board");
            let mut store = self.store()?;
            let board_id = store
                .create_board(title)
                .map_err(tool_error)?
                .board
                .id()
                .to_owned();
            board_info(&store, &board_id)
        })
    }

    #[tool(name = "boards.rename", description = "Change a board's title")]
    fn boards_rename(
        &self,
        Parameters(args): Parameters<RenameBoardArgs>,
    ) -> Result<Json<BoardInfo>, ErrorData> {
        traced("boards.rename", || {
            self.edit_board(&args.board_id, |board| board.set_title(&args.title))
        })
    }

    #[tool(
        name = "boards.pin",
        description = "Pin or unpin a board. Pinned boards are listed first on Home"
    )]
    fn boards_pin(
        &self,
        Parameters(args): Parameters<PinBoardArgs>,
    ) -> Result<Json<BoardInfo>, ErrorData> {
        traced("boards.pin", || {
            self.edit_board(&args.board_id, |board| board.set_pinned(args.pinned))
        })
    }

    #[tool(
        name = "boards.archive",
        description = "Archive a board. Its nodes and documents are kept; it is hidden from the active list"
    )]
    fn boards_archive(
        &self,
        Parameters(args): Parameters<BoardIdArgs>,
    ) -> Result<Json<BoardInfo>, ErrorData> {
        traced("boards.archive", || {
            self.edit_board(&args.board_id, |board| board.set_archived(true))
        })
    }

    #[tool(
        name = "boards.unarchive",
        description = "Restore an archived board to the active list"
    )]
    fn boards_unarchive(
        &self,
        Parameters(args): Parameters<BoardIdArgs>,
    ) -> Result<Json<BoardInfo>, ErrorData> {
        traced("boards.unarchive", || {
            self.edit_board(&args.board_id, |board| board.set_archived(false))
        })
    }

    #[tool(
        name = "boards.duplicate",
        description = "Copy a board: its nodes, positions, sizes, stacking order, connections and tags. Documents are shared with the original; notes (post-its) are copied, since a note lives on one board. The copy gets a new board_id and the title \"<title> copy\"; it is not pinned or archived. The original is unchanged"
    )]
    fn boards_duplicate(
        &self,
        Parameters(args): Parameters<BoardIdArgs>,
    ) -> Result<Json<BoardInfo>, ErrorData> {
        traced("boards.duplicate", || {
            let mut store = self.store()?;
            let summary = store.duplicate_board(&args.board_id).map_err(tool_error)?;
            Ok(Json(BoardInfo::from(summary)))
        })
    }

    #[tool(
        name = "settings.read",
        description = "Read Morgan's settings from its config file (~/.config/morgan/config.toml): values, the file path, any parse error, and where the data folder is now and after restart"
    )]
    fn settings_read(&self) -> Result<Json<SettingsView>, ErrorData> {
        traced("settings.read", || {
            crate::mcp_settings::read(&self.data_dir()?).map(Json)
        })
    }

    #[tool(
        name = "settings.update",
        description = "Change Morgan's settings. Omitted fields stay as they are. Keeps the file's comments and unknown keys. Refused while the file is invalid. The open app applies canvas settings live; data_dir applies after restart and never moves data"
    )]
    fn settings_update(
        &self,
        Parameters(args): Parameters<SettingsUpdateArgs>,
    ) -> Result<Json<SettingsView>, ErrorData> {
        traced("settings.update", || {
            crate::mcp_settings::update(&self.data_dir()?, args).map(Json)
        })
    }

    /// The data folder of the open store.
    fn data_dir(&self) -> Result<std::path::PathBuf, ErrorData> {
        let status = self.store()?.status().map_err(tool_error)?;
        Ok(status.path.parent().unwrap_or(&status.path).to_owned())
    }

    /// Applies one board edit and reports the board as it is afterwards.
    fn edit_board(
        &self,
        board_id: &str,
        edit: impl FnOnce(&mut Board) -> Result<(), Error>,
    ) -> Result<Json<BoardInfo>, ErrorData> {
        let mut store = self.store()?;
        store.edit_board(board_id, edit).map_err(tool_error)?;
        board_info(&store, board_id)
    }

    pub(crate) fn store(&self) -> Result<MutexGuard<'_, Store>, ErrorData> {
        self.store
            .lock()
            .map_err(|_| ErrorData::internal_error("store lock poisoned", None))
    }

    fn create_node(
        &self,
        board_id: Option<&str>,
        kind: NodeKind,
        text: &str,
        x: f64,
        y: f64,
    ) -> Result<Json<CreatedNode>, ErrorData> {
        let mut store = self.store()?;
        let mut opened = open_board(&mut store, board_id)?;
        let (node_id, content_id) = opened.create_node(kind, text, x, y).map_err(tool_error)?;
        store.save(&mut opened).map_err(tool_error)?;
        Ok(Json(CreatedNode {
            board_id: opened.board.id().to_owned(),
            node_id,
            content_id,
        }))
    }
}

/// One span per tool call: tool name, duration and outcome (`ok`, `invalid_params`, `internal_error`).
pub(crate) fn traced<T>(
    tool: &'static str,
    call: impl FnOnce() -> Result<T, ErrorData>,
) -> Result<T, ErrorData> {
    let span = tracing::info_span!("mcp.tool_call", tool, outcome = tracing::field::Empty);
    let result = span.in_scope(call);
    span.record(
        "outcome",
        match &result {
            Ok(_) => "ok",
            Err(error) if error.code == rmcp::model::ErrorCode::INVALID_PARAMS => "invalid_params",
            Err(_) => "internal_error",
        },
    );
    result
}

fn board_info(store: &Store, board_id: &str) -> Result<Json<BoardInfo>, ErrorData> {
    store
        .board_summary(board_id)
        .map(|summary| Json(BoardInfo::from(summary)))
        .map_err(tool_error)
}

fn open_board(store: &mut Store, board_id: Option<&str>) -> Result<OpenedBoard, ErrorData> {
    match board_id {
        Some(id) => store.open_board(id),
        None => store.open_default_board(),
    }
    .map_err(tool_error)
}

pub(crate) fn tool_error(error: Error) -> ErrorData {
    match error {
        Error::InvalidBoardEdit(_) | Error::InvalidTag(_) | Error::DocMissing(_) => {
            ErrorData::invalid_params(error.to_string(), None)
        }
        _ => ErrorData::internal_error(error.to_string(), None),
    }
}

#[tool_handler(
    router = (Self::tool_router() + Self::tags_router() + Self::knowledge_router()),
    name = "morgan",
    instructions = "Morgan: local boards, documents and tags. Tools act on the same store as the desktop app."
)]
impl ServerHandler for MorganMcp {}

/// Serves MCP on stdin/stdout until the client disconnects.
/// Stdout carries protocol frames only; diagnostics go to stderr.
pub fn run() -> anyhow::Result<()> {
    let store = Store::open_default()?;
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()?;
    runtime.block_on(async {
        let server = MorganMcp {
            store: Mutex::new(store),
        };
        let service = server.serve(rmcp::transport::stdio()).await?;
        service.waiting().await?;
        anyhow::Ok(())
    })
}
