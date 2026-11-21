//! Tag tools for `morgan mcp`. They call the same core API as the desktop app's tag commands.

use morgan_core::item_tags::ItemTag;
use morgan_core::tags::{TagNode, TagRef, TaggedItem};
use rmcp::{
    ErrorData,
    handler::server::wrapper::{Json, Parameters},
    schemars, tool, tool_router,
};
use serde::{Deserialize, Serialize};

use crate::mcp::{MorganMcp, tool_error, traced};

#[derive(Deserialize, schemars::JsonSchema)]
pub(crate) struct CreateTagArgs {
    /// Parent tag id. Omit to create a root tag.
    parent_id: Option<String>,
    /// Name, trimmed. No `/`. Unique among active siblings, ignoring case.
    name: String,
}

#[derive(Deserialize, schemars::JsonSchema)]
pub(crate) struct RenameTagArgs {
    tag_id: String,
    name: String,
}

#[derive(Deserialize, schemars::JsonSchema)]
pub(crate) struct MoveTagArgs {
    tag_id: String,
    /// New parent tag id. Omit or null to move the tag to the root.
    parent_id: Option<String>,
}

#[derive(Deserialize, schemars::JsonSchema)]
pub(crate) struct TagIdArgs {
    tag_id: String,
}

#[derive(Deserialize, schemars::JsonSchema)]
pub(crate) struct MergeTagArgs {
    /// Tag to merge away. It becomes an alias of `into_id` and is archived.
    from_id: String,
    /// Surviving tag. Items tagged with `from_id` resolve to it.
    into_id: String,
}

#[derive(Deserialize, schemars::JsonSchema)]
pub(crate) struct ApplyTagArgs {
    /// Board, doc or post-it id (a doc or post-it takes its content id).
    target_id: String,
    /// Tag id. Give this or `path`, not both.
    tag_id: Option<String>,
    /// Tag path such as `ledger/posting`. Give this or `tag_id`, not both.
    path: Option<String>,
    /// With `path`: create the missing tags of the path. Defaults to false.
    create: Option<bool>,
}

#[derive(Deserialize, schemars::JsonSchema)]
pub(crate) struct RemoveTagArgs {
    target_id: String,
    /// Tag id. Give this or `path`, not both.
    tag_id: Option<String>,
    /// Tag path. Give this or `tag_id`, not both. Never creates tags.
    path: Option<String>,
}

#[derive(Deserialize, schemars::JsonSchema)]
pub(crate) struct TagItemsArgs {
    /// Tag id. Give this or `path`, not both.
    tag_id: Option<String>,
    /// Tag path such as `billing`. Matches the tag and its descendants.
    path: Option<String>,
}

#[derive(Deserialize, schemars::JsonSchema)]
pub(crate) struct TargetArgs {
    target_id: String,
}

#[derive(Serialize, schemars::JsonSchema)]
pub(crate) struct TagNodeView {
    id: String,
    name: String,
    path: String,
    /// Items tagged with this tag itself.
    count: usize,
    /// Items tagged with this tag or any descendant, each counted once.
    total: usize,
    children: Vec<TagNodeView>,
}

impl From<TagNode> for TagNodeView {
    fn from(node: TagNode) -> Self {
        Self {
            id: node.id,
            name: node.name,
            path: node.path,
            count: node.count,
            total: node.total,
            children: node.children.into_iter().map(TagNodeView::from).collect(),
        }
    }
}

#[derive(Serialize, schemars::JsonSchema)]
pub(crate) struct TagsTreeView {
    tags: Vec<TagNodeView>,
}

#[derive(Serialize, schemars::JsonSchema)]
pub(crate) struct TagView {
    id: String,
    path: String,
}

impl From<ItemTag> for TagView {
    fn from(tag: ItemTag) -> Self {
        Self {
            id: tag.id,
            path: tag.path,
        }
    }
}

impl From<TagRef> for TagView {
    fn from(tag: TagRef) -> Self {
        Self {
            id: tag.id,
            path: tag.path,
        }
    }
}

/// The tag a change was made to. `path` is null when the tag is archived or merged.
#[derive(Serialize, schemars::JsonSchema)]
pub(crate) struct TagChangedView {
    tag_id: String,
    path: Option<String>,
}

#[derive(Serialize, schemars::JsonSchema)]
pub(crate) struct TaggedItemView {
    target_id: String,
    /// `board`, `doc` or `postit`.
    target_kind: String,
    title: String,
}

impl From<TaggedItem> for TaggedItemView {
    fn from(item: TaggedItem) -> Self {
        Self {
            target_id: item.target_id,
            target_kind: item.target_kind,
            title: item.title,
        }
    }
}

#[derive(Serialize, schemars::JsonSchema)]
pub(crate) struct TagItemsView {
    /// The tag id the query resolved to (through merges).
    tag_id: String,
    items: Vec<TaggedItemView>,
}

#[derive(Serialize, schemars::JsonSchema)]
pub(crate) struct UntaggedView {
    items: Vec<TaggedItemView>,
}

#[derive(Serialize, schemars::JsonSchema)]
pub(crate) struct TargetTagsView {
    target_id: String,
    tags: Vec<TagView>,
}

#[derive(Serialize, schemars::JsonSchema)]
pub(crate) struct TagLinkView {
    target_id: String,
    tag_id: String,
}

#[tool_router(router = tags_router, vis = "pub(crate)")]
impl MorganMcp {
    #[tool(
        name = "tags.tree",
        description = "Read the active tag tree: each tag with its id, full path, direct item count and total count including descendants"
    )]
    fn tags_tree(&self) -> Result<Json<TagsTreeView>, ErrorData> {
        traced("tags.tree", || {
            let tree = self.store()?.tag_tree().map_err(tool_error)?;
            Ok(Json(TagsTreeView {
                tags: tree.into_iter().map(TagNodeView::from).collect(),
            }))
        })
    }

    #[tool(
        name = "tag.create",
        description = "Create a tag under a parent id, or at the root when parent_id is omitted. Names are unique among active siblings, ignoring case"
    )]
    fn tag_create(
        &self,
        Parameters(args): Parameters<CreateTagArgs>,
    ) -> Result<Json<TagChangedView>, ErrorData> {
        traced("tag.create", || {
            let mut store = self.store()?;
            let id = store
                .create_tag(args.parent_id.as_deref(), &args.name)
                .map_err(tool_error)?;
            changed(&mut store, id)
        })
    }

    #[tool(
        name = "tag.rename",
        description = "Rename an active tag. Touches only the tag tree; items keep their tag ids and paths follow"
    )]
    fn tag_rename(
        &self,
        Parameters(args): Parameters<RenameTagArgs>,
    ) -> Result<Json<TagChangedView>, ErrorData> {
        traced("tag.rename", || {
            let mut store = self.store()?;
            store
                .rename_tag(&args.tag_id, &args.name)
                .map_err(tool_error)?;
            changed(&mut store, args.tag_id)
        })
    }

    #[tool(
        name = "tag.move",
        description = "Re-parent an active tag. Omit parent_id or pass null to move it to the root. Rejects moves under itself or its descendants"
    )]
    fn tag_move(
        &self,
        Parameters(args): Parameters<MoveTagArgs>,
    ) -> Result<Json<TagChangedView>, ErrorData> {
        traced("tag.move", || {
            let mut store = self.store()?;
            store
                .move_tag(&args.tag_id, args.parent_id.as_deref())
                .map_err(tool_error)?;
            changed(&mut store, args.tag_id)
        })
    }

    #[tool(
        name = "tag.archive",
        description = "Archive a tag and its subtree. Hides them from the tree and from item queries; items keep their tag ids. Archiving twice does nothing"
    )]
    fn tag_archive(
        &self,
        Parameters(args): Parameters<TagIdArgs>,
    ) -> Result<Json<TagChangedView>, ErrorData> {
        traced("tag.archive", || {
            let mut store = self.store()?;
            store.archive_tag(&args.tag_id).map_err(tool_error)?;
            changed(&mut store, args.tag_id)
        })
    }

    #[tool(
        name = "tag.merge",
        description = "Merge tag from_id into into_id. from_id is archived and becomes an alias: items tagged with it are listed under into_id. The tag must have no active children"
    )]
    fn tag_merge(
        &self,
        Parameters(args): Parameters<MergeTagArgs>,
    ) -> Result<Json<TagChangedView>, ErrorData> {
        traced("tag.merge", || {
            let mut store = self.store()?;
            store
                .merge_tag(&args.from_id, &args.into_id)
                .map_err(tool_error)?;
            changed(&mut store, args.from_id)
        })
    }

    #[tool(
        name = "tag.apply",
        description = "Tag a board, doc or post-it by tag_id, or by path such as ledger/posting. With path and create=true, missing tags of the path are created. Applying twice stores the tag once"
    )]
    fn tag_apply(
        &self,
        Parameters(args): Parameters<ApplyTagArgs>,
    ) -> Result<Json<TagLinkView>, ErrorData> {
        traced("tag.apply", || {
            let mut store = self.store()?;
            let tag_id = match (args.tag_id, args.path) {
                (Some(tag_id), None) => {
                    store
                        .apply_tag(&args.target_id, &tag_id)
                        .map_err(tool_error)?;
                    tag_id
                }
                (None, Some(path)) => store
                    .apply_tag_at_path(&args.target_id, &path, args.create.unwrap_or(false))
                    .map_err(tool_error)?,
                _ => {
                    return Err(ErrorData::invalid_params(
                        "give exactly one of tag_id or path",
                        None,
                    ));
                }
            };
            Ok(Json(TagLinkView {
                target_id: args.target_id,
                tag_id,
            }))
        })
    }

    #[tool(
        name = "tag.remove",
        description = "Remove a tag from a board, doc or post-it, by tag_id or by existing path. Removing a tag the item lacks does nothing"
    )]
    fn tag_remove(
        &self,
        Parameters(args): Parameters<RemoveTagArgs>,
    ) -> Result<Json<TagLinkView>, ErrorData> {
        traced("tag.remove", || {
            let mut store = self.store()?;
            let tag_id = resolve_tag(&mut store, args.tag_id, args.path, false)?;
            store
                .remove_tag(&args.target_id, &tag_id)
                .map_err(tool_error)?;
            Ok(Json(TagLinkView {
                target_id: args.target_id,
                tag_id,
            }))
        })
    }

    #[tool(
        name = "tags.items",
        description = "List the boards, docs and post-its tagged with a tag, by tag_id or path, including items of its descendants and of merged tags"
    )]
    fn tags_items(
        &self,
        Parameters(args): Parameters<TagItemsArgs>,
    ) -> Result<Json<TagItemsView>, ErrorData> {
        traced("tags.items", || {
            let mut store = self.store()?;
            let tag_id = resolve_tag(&mut store, args.tag_id, args.path, false)?;
            let items = store.tag_items(&tag_id).map_err(tool_error)?;
            Ok(Json(TagItemsView {
                tag_id,
                items: items.into_iter().map(TaggedItemView::from).collect(),
            }))
        })
    }

    #[tool(
        name = "tags.untagged",
        description = "List the active boards, docs and post-its that have no active tag (archived items are left out). Boards come first"
    )]
    fn tags_untagged(&self) -> Result<Json<UntaggedView>, ErrorData> {
        traced("tags.untagged", || {
            let items = self.store()?.untagged_items().map_err(tool_error)?;
            Ok(Json(UntaggedView {
                items: items.into_iter().map(TaggedItemView::from).collect(),
            }))
        })
    }

    #[tool(
        name = "tags.of",
        description = "List the active tags of one board, doc or post-it, with their paths"
    )]
    fn tags_of(
        &self,
        Parameters(args): Parameters<TargetArgs>,
    ) -> Result<Json<TargetTagsView>, ErrorData> {
        traced("tags.of", || {
            let tags = self.store()?.tags_of(&args.target_id).map_err(tool_error)?;
            Ok(Json(TargetTagsView {
                target_id: args.target_id,
                tags: tags.into_iter().map(TagView::from).collect(),
            }))
        })
    }
}

/// Exactly one of `tag_id` or `path` names the tag.
fn resolve_tag(
    store: &mut morgan_core::Store,
    tag_id: Option<String>,
    path: Option<String>,
    create: bool,
) -> Result<String, ErrorData> {
    match (tag_id, path) {
        (Some(id), None) => Ok(id),
        (None, Some(path)) => store.tag_id_for_path(&path, create).map_err(tool_error),
        _ => Err(ErrorData::invalid_params(
            "give exactly one of tag_id or path",
            None,
        )),
    }
}

fn changed(
    store: &mut morgan_core::Store,
    tag_id: String,
) -> Result<Json<TagChangedView>, ErrorData> {
    let path = store.tag_path(&tag_id).map_err(tool_error)?;
    Ok(Json(TagChangedView { tag_id, path }))
}
