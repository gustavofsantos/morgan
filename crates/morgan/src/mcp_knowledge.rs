//! Knowledge tools for `morgan mcp`: find docs and post-its across boards. They call the same
//! core query (`Store::knowledge`) as the app's Knowledge screen.

use morgan_core::board::NodeKind;
use morgan_core::knowledge::{KnowledgeItem, KnowledgeQuery, PlacementFilter};
use morgan_core::library::Placement;
use rmcp::{
    ErrorData,
    handler::server::wrapper::{Json, Parameters},
    schemars, tool, tool_router,
};
use serde::{Deserialize, Serialize};

use crate::mcp::{MorganMcp, tool_error, traced};
use crate::mcp_tags::TagView;

const DEFAULT_LIMIT: usize = 50;

#[derive(Deserialize, schemars::JsonSchema)]
#[serde(rename_all = "lowercase")]
pub(crate) enum KindArg {
    Doc,
    Postit,
}

#[derive(Deserialize, schemars::JsonSchema)]
pub(crate) struct KnowledgeSearchArgs {
    /// Words to find in titles and bodies (doc blocks, table cells, post-it text). Each word
    /// matches as a prefix, ignoring case and accents; every word must match. Omit to list items
    /// without a text filter, most recently changed first.
    query: Option<String>,
    /// Tag paths such as `catalog/sku`. Every tag must match; a tag also matches its descendants.
    tags: Option<Vec<String>>,
    /// Tag ids, combined with `tags`. A merged tag resolves to its target.
    tag_ids: Option<Vec<String>>,
    /// Only docs or only post-its.
    kind: Option<KindArg>,
    /// Only items with a node on this board. Cannot be combined with `unplaced`.
    board_id: Option<String>,
    /// `true`: only items with no node on any board.
    unplaced: Option<bool>,
    /// `true`: only archived items. Defaults to false (active items only).
    archived: Option<bool>,
    /// At most this many items. Defaults to 50.
    limit: Option<usize>,
}

#[derive(Serialize, schemars::JsonSchema)]
pub(crate) struct PlacementView {
    board_id: String,
    node_id: String,
}

impl From<Placement> for PlacementView {
    fn from(placement: Placement) -> Self {
        Self {
            board_id: placement.board_id,
            node_id: placement.node_id,
        }
    }
}

#[derive(Serialize, schemars::JsonSchema)]
pub(crate) struct KnowledgeItemView {
    /// Pass to `doc.read` (docs) or as `content_id` to node tools.
    content_id: String,
    /// `doc` or `postit`.
    kind: String,
    title: String,
    /// ms since the Unix epoch.
    updated_at: i64,
    /// ms since the Unix epoch; null while active.
    archived_at: Option<i64>,
    tags: Vec<TagView>,
    /// Active nodes showing this item. Empty when it sits on no board.
    placements: Vec<PlacementView>,
}

impl From<KnowledgeItem> for KnowledgeItemView {
    fn from(item: KnowledgeItem) -> Self {
        Self {
            content_id: item.content_id,
            kind: item.kind,
            title: item.title,
            updated_at: item.updated_at,
            archived_at: item.archived_at,
            tags: item.tags.into_iter().map(TagView::from).collect(),
            placements: item
                .placements
                .into_iter()
                .map(PlacementView::from)
                .collect(),
        }
    }
}

#[derive(Serialize, schemars::JsonSchema)]
pub(crate) struct KnowledgeSearchView {
    /// Best match first with a query; otherwise most recently changed first.
    items: Vec<KnowledgeItemView>,
}

#[tool_router(router = knowledge_router, vis = "pub(crate)")]
impl MorganMcp {
    #[tool(
        name = "knowledge.search",
        description = "Find docs and post-its across all boards by text, tags, kind and placement. Returns content ids, titles, kinds, tags and the boards and nodes each item sits on"
    )]
    fn knowledge_search(
        &self,
        Parameters(args): Parameters<KnowledgeSearchArgs>,
    ) -> Result<Json<KnowledgeSearchView>, ErrorData> {
        traced("knowledge.search", || {
            let mut store = self.store()?;
            let placement = match (args.board_id, args.unplaced.unwrap_or(false)) {
                (Some(_), true) => {
                    return Err(ErrorData::invalid_params(
                        "give board_id or unplaced, not both",
                        None,
                    ));
                }
                (Some(board_id), false) => PlacementFilter::OnBoard(board_id),
                (None, true) => PlacementFilter::Unplaced,
                (None, false) => PlacementFilter::Any,
            };
            let mut tag_ids = args.tag_ids.unwrap_or_default();
            for path in args.tags.unwrap_or_default() {
                tag_ids.push(store.tag_id_for_path(&path, false).map_err(tool_error)?);
            }
            let query = KnowledgeQuery {
                text: args.query,
                tag_ids,
                kind: args.kind.map(|kind| match kind {
                    KindArg::Doc => NodeKind::Doc,
                    KindArg::Postit => NodeKind::PostIt,
                }),
                placement,
                archived: args.archived.unwrap_or(false),
                limit: Some(args.limit.unwrap_or(DEFAULT_LIMIT)),
            };
            let items = store.knowledge(&query).map_err(tool_error)?;
            Ok(Json(KnowledgeSearchView {
                items: items.into_iter().map(KnowledgeItemView::from).collect(),
            }))
        })
    }
}
