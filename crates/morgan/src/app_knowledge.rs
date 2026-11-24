//! The Knowledge screen's command. It is the same core query (`Store::knowledge`) that
//! `morgan mcp`'s `knowledge.search` calls, so a person and an agent get the same results.

use morgan_core::board::NodeKind;
use morgan_core::knowledge::{KnowledgeItem, KnowledgeQuery, PlacementFilter};
use morgan_core::library::BoardCount;
use morgan_core::removal::RemovedItem;
use serde::{Deserialize, Serialize};

use super::{AppState, lock};

/// The Knowledge screen's filters. Field names stay snake_case, like the MCP tool's arguments.
#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub(crate) struct KnowledgeArgs {
    /// Words to find in titles and bodies; blank means no text filter.
    text: Option<String>,
    /// Every tag must match, each with its descendants.
    tag_ids: Vec<String>,
    /// `doc`, `postit` or `todo`.
    kind: Option<String>,
    /// Only items with a node on this board.
    board_id: Option<String>,
    /// Only items on no board. Cannot be combined with `board_id`.
    unplaced: bool,
    /// Only archived items, instead of only active ones.
    archived: bool,
    limit: Option<usize>,
}

impl AppState {
    pub(crate) fn knowledge(&self, query: KnowledgeArgs) -> Result<Vec<KnowledgeItem>, String> {
        let kind = match query.kind.as_deref() {
            None => None,
            Some("doc") => Some(NodeKind::Doc),
            Some("postit") => Some(NodeKind::PostIt),
            Some("todo") => Some(NodeKind::Todo),
            Some(other) => return Err(format!("kind must be doc, postit or todo, not {other}")),
        };
        let placement = match (query.board_id, query.unplaced) {
            (Some(_), true) => return Err("give board_id or unplaced, not both".to_owned()),
            (Some(board_id), false) => PlacementFilter::OnBoard(board_id),
            (None, true) => PlacementFilter::Unplaced,
            (None, false) => PlacementFilter::Any,
        };
        lock(self)?
            .store
            .knowledge(&KnowledgeQuery {
                text: query.text,
                tag_ids: query.tag_ids,
                kind,
                placement,
                archived: query.archived,
                limit: query.limit,
            })
            .map_err(|error| error.to_string())
    }
}

/// A node `place_content` added, as the UI reads it.
#[derive(Debug, Serialize)]
pub(crate) struct PlacedNodeInfo {
    pub(crate) board_id: String,
    pub(crate) node_id: String,
    pub(crate) content_id: String,
}

impl AppState {
    /// Places an existing doc or post-it on a board, as `node.create` with `content_id` does.
    pub(crate) fn place_content(
        &self,
        board_id: String,
        content_id: String,
    ) -> Result<PlacedNodeInfo, String> {
        let placed = lock(self)?
            .store
            .place_content(&board_id, &content_id, None)
            .map_err(|error| error.to_string())?;
        Ok(PlacedNodeInfo {
            board_id: placed.board_id,
            node_id: placed.node_id,
            content_id: placed.content_id,
        })
    }

    /// How many boards each placed doc or post-it sits on.
    pub(crate) fn board_counts(&self) -> Result<Vec<BoardCount>, String> {
        lock(self)?
            .store
            .board_counts()
            .map_err(|error| error.to_string())
    }
}

impl AppState {
    /// The board's removed notes and documents, newest first.
    pub(crate) fn removed_items(&self, board_id: String) -> Result<Vec<RemovedItem>, String> {
        lock(self)?
            .store
            .removed_items(&board_id)
            .map_err(|error| error.to_string())
    }

    /// Puts a removed node back; a note's content comes back with it.
    pub(crate) fn restore_node(&self, board_id: String, node_id: String) -> Result<(), String> {
        lock(self)?
            .store
            .restore_node(&board_id, &node_id)
            .map_err(|error| error.to_string())
    }
}
