//! Board tools for `morgan mcp`: list, create, rename, pin, archive and duplicate boards.
//! The app's board switcher does the same things through the same core calls.

use morgan_core::BoardSummary;
use rmcp::schemars;
use serde::{Deserialize, Serialize};

use crate::mcp_tags::TagView;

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
pub(crate) struct BoardInfo {
    pub(crate) board_id: String,
    pub(crate) title: String,
    pub(crate) pinned: bool,
    /// When the board was archived, in ms since the Unix epoch. Null while the board is active.
    pub(crate) archived_at: Option<i64>,
    /// Active nodes on the board.
    pub(crate) node_count: usize,
    /// When the board last changed, in ms since the Unix epoch.
    pub(crate) updated_at: i64,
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
