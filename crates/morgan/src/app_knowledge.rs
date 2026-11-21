//! The Knowledge screen's command. It is the same core query (`Store::knowledge`) that
//! `morgan mcp`'s `knowledge.search` calls, so a person and an agent get the same results.

use morgan_core::board::NodeKind;
use morgan_core::knowledge::{KnowledgeItem, KnowledgeQuery, PlacementFilter};
use serde::Deserialize;

use super::{AppState, lock};

/// The Knowledge screen's filters. Field names stay snake_case, like the MCP tool's arguments.
#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub(crate) struct KnowledgeArgs {
    /// Words to find in titles and bodies; blank means no text filter.
    text: Option<String>,
    /// Every tag must match, each with its descendants.
    tag_ids: Vec<String>,
    /// `doc` or `postit`.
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
            Some(other) => return Err(format!("kind must be doc or postit, not {other}")),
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
