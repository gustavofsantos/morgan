//! Board tools: list, create, rename, pin, archive and duplicate boards.
//! The app's board switcher does the same things through the same core calls.

use std::collections::HashMap;

use morgan_core::{BoardSummary, Store, board::Board};
use rmcp::schemars;
use serde::{Deserialize, Serialize};

use crate::registry::{Tool, ToolContext, ToolError};
use crate::tags::TagView;

#[derive(Deserialize, schemars::JsonSchema)]
pub(crate) struct BoardIdArgs {
    /// Board UUID, as `boards.list` returns it.
    pub(crate) board_id: String,
}

#[derive(Deserialize, schemars::JsonSchema)]
pub(crate) struct CreateBoardArgs {
    /// Title of the new board. Omit to use "Untitled board".
    pub(crate) title: Option<String>,
}

#[derive(Deserialize, schemars::JsonSchema)]
pub(crate) struct RenameBoardArgs {
    /// Board UUID, as `boards.list` returns it.
    pub(crate) board_id: String,
    /// The new title. Surrounding spaces are removed; an empty title is refused.
    pub(crate) title: String,
}

#[derive(Deserialize, schemars::JsonSchema)]
pub(crate) struct PinBoardArgs {
    /// Board UUID, as `boards.list` returns it.
    pub(crate) board_id: String,
    /// `true` pins the board, `false` unpins it.
    pub(crate) pinned: bool,
}

/// One board, as `boards.list` and the board tools report it.
#[derive(Serialize, schemars::JsonSchema)]
pub struct BoardInfo {
    pub board_id: String,
    pub title: String,
    pub pinned: bool,
    /// When the board was archived, in ms since the Unix epoch. Null while the board is active.
    pub archived_at: Option<i64>,
    /// Active nodes on the board.
    pub node_count: usize,
    /// When the board last changed, in ms since the Unix epoch.
    pub updated_at: i64,
}

impl From<BoardSummary> for BoardInfo {
    fn from(summary: BoardSummary) -> Self {
        let BoardSummary {
            id,
            title,
            pinned,
            archived_at,
            node_count,
            updated_at,
        } = summary;
        Self {
            board_id: id,
            title,
            pinned,
            archived_at,
            node_count,
            updated_at,
        }
    }
}

/// A board in `boards.list`: its summary and its active tags.
#[derive(Serialize, schemars::JsonSchema)]
pub(crate) struct ListedBoard {
    #[serde(flatten)]
    pub(crate) board: BoardInfo,
    /// Active tags, sorted by path.
    pub(crate) tags: Vec<TagView>,
}

#[derive(Serialize, schemars::JsonSchema)]
pub(crate) struct BoardList {
    /// Every board, archived ones included, oldest first.
    pub(crate) boards: Vec<ListedBoard>,
}

pub(crate) fn register(tools: &mut Vec<Tool>) {
    tools.push(Tool::without_args(
        "boards.list",
        "List every board with its title, pinned and archived state, tags, node count and last change time",
        boards_list,
    ));
    tools.push(Tool::new(
        "boards.create",
        "Create an empty board. Pass its board_id to board tools to work on it; the app keeps showing the board the person has open",
        boards_create,
    ));
    tools.push(Tool::new(
        "boards.rename",
        "Change a board's title",
        boards_rename,
    ));
    tools.push(Tool::new(
        "boards.pin",
        "Pin or unpin a board. Pinned boards are listed first on Home",
        boards_pin,
    ));
    tools.push(Tool::new(
        "boards.archive",
        "Archive a board. Its nodes and documents are kept; it is hidden from the active list",
        boards_archive,
    ));
    tools.push(Tool::new(
        "boards.unarchive",
        "Restore an archived board to the active list",
        boards_unarchive,
    ));
    tools.push(Tool::new(
        "boards.duplicate",
        "Copy a board: its nodes, positions, sizes, stacking order, connections and tags. Documents are shared with the original; notes (post-its) are copied, since a note lives on one board. The copy gets a new board_id and the title \"<title> copy\"; it is not pinned or archived. The original is unchanged",
        boards_duplicate,
    ));
}

fn boards_list(cx: &mut ToolContext<'_>) -> Result<BoardList, ToolError> {
    let boards = cx.store.list_boards()?;
    let mut tags: HashMap<String, Vec<TagView>> = HashMap::new();
    for tag in cx.store.item_tags()? {
        tags.entry(tag.target_id.clone())
            .or_default()
            .push(TagView::from(tag));
    }
    Ok(BoardList {
        boards: boards
            .into_iter()
            .map(|summary| ListedBoard {
                tags: tags.remove(&summary.id).unwrap_or_default(),
                board: BoardInfo::from(summary),
            })
            .collect(),
    })
}

fn boards_create(cx: &mut ToolContext<'_>, args: CreateBoardArgs) -> Result<BoardInfo, ToolError> {
    let title = args.title.as_deref().unwrap_or("Untitled board");
    let board_id = cx.store.create_board(title)?.board.id().to_owned();
    board_info(cx.store, &board_id)
}

fn boards_rename(cx: &mut ToolContext<'_>, args: RenameBoardArgs) -> Result<BoardInfo, ToolError> {
    edit_board(cx.store, &args.board_id, |board| {
        board.set_title(&args.title)
    })
}

fn boards_pin(cx: &mut ToolContext<'_>, args: PinBoardArgs) -> Result<BoardInfo, ToolError> {
    edit_board(cx.store, &args.board_id, |board| {
        board.set_pinned(args.pinned)
    })
}

fn boards_archive(cx: &mut ToolContext<'_>, args: BoardIdArgs) -> Result<BoardInfo, ToolError> {
    edit_board(cx.store, &args.board_id, |board| board.set_archived(true))
}

fn boards_unarchive(cx: &mut ToolContext<'_>, args: BoardIdArgs) -> Result<BoardInfo, ToolError> {
    edit_board(cx.store, &args.board_id, |board| board.set_archived(false))
}

fn boards_duplicate(cx: &mut ToolContext<'_>, args: BoardIdArgs) -> Result<BoardInfo, ToolError> {
    Ok(BoardInfo::from(cx.store.duplicate_board(&args.board_id)?))
}

/// Applies one board edit and reports the board as it is afterwards.
fn edit_board(
    store: &mut Store,
    board_id: &str,
    edit: impl FnOnce(&mut Board) -> morgan_core::Result<()>,
) -> Result<BoardInfo, ToolError> {
    store.edit_board(board_id, edit)?;
    board_info(store, board_id)
}

pub(crate) fn board_info(store: &Store, board_id: &str) -> Result<BoardInfo, ToolError> {
    Ok(BoardInfo::from(store.board_summary(board_id)?))
}
