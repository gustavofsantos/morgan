//! Tag tools. They call the same core API as the desktop app's tag commands.

use morgan_core::Store;
use morgan_core::item_tags::ItemTag;
use morgan_core::tags::{TagNode, TagRef, TaggedItem};
use rmcp::schemars;
use serde::{Deserialize, Serialize};

use crate::registry::{Tool, ToolContext, ToolError};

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
    /// Tag path such as `orders/returns`. Give this or `tag_id`, not both.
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
    /// Tag path such as `catalog`. Matches the tag and its descendants.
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

pub(crate) fn register(tools: &mut Vec<Tool>) {
    tools.push(Tool::without_args(
        "tags.tree",
        "Read the active tag tree: each tag with its id, full path, direct item count and total count including descendants",
        tags_tree,
    ));
    tools.push(Tool::new(
        "tag.create",
        "Create a tag under a parent id, or at the root when parent_id is omitted. Names are unique among active siblings, ignoring case",
        tag_create,
    ));
    tools.push(Tool::new(
        "tag.rename",
        "Rename an active tag. Touches only the tag tree; items keep their tag ids and paths follow",
        tag_rename,
    ));
    tools.push(Tool::new(
        "tag.move",
        "Re-parent an active tag. Omit parent_id or pass null to move it to the root. Rejects moves under itself or its descendants",
        tag_move,
    ));
    tools.push(Tool::new(
        "tag.archive",
        "Archive a tag and its subtree. Hides them from the tree and from item queries; items keep their tag ids. Archiving twice does nothing",
        tag_archive,
    ));
    tools.push(Tool::new(
        "tag.merge",
        "Merge tag from_id into into_id. from_id is archived and becomes an alias: items tagged with it are listed under into_id. The tag must have no active children",
        tag_merge,
    ));
    tools.push(Tool::new(
        "tag.apply",
        "Tag a board, doc or post-it by tag_id, or by path such as orders/returns. With path and create=true, missing tags of the path are created. Applying twice stores the tag once",
        tag_apply,
    ));
    tools.push(Tool::new(
        "tag.remove",
        "Remove a tag from a board, doc or post-it, by tag_id or by existing path. Removing a tag the item lacks does nothing",
        tag_remove,
    ));
    tools.push(Tool::new(
        "tags.items",
        "List the boards, docs and post-its tagged with a tag, by tag_id or path, including items of its descendants and of merged tags",
        tags_items,
    ));
    tools.push(Tool::without_args(
        "tags.untagged",
        "List the active boards, docs and post-its that have no active tag (archived items are left out). Boards come first",
        tags_untagged,
    ));
    tools.push(Tool::new(
        "tags.of",
        "List the active tags of one board, doc or post-it, with their paths",
        tags_of,
    ));
}

fn tags_tree(cx: &mut ToolContext<'_>) -> Result<TagsTreeView, ToolError> {
    let tree = cx.store.tag_tree()?;
    Ok(TagsTreeView {
        tags: tree.into_iter().map(TagNodeView::from).collect(),
    })
}

fn tag_create(cx: &mut ToolContext<'_>, args: CreateTagArgs) -> Result<TagChangedView, ToolError> {
    let id = cx.store.create_tag(args.parent_id.as_deref(), &args.name)?;
    changed(cx.store, id)
}

fn tag_rename(cx: &mut ToolContext<'_>, args: RenameTagArgs) -> Result<TagChangedView, ToolError> {
    cx.store.rename_tag(&args.tag_id, &args.name)?;
    changed(cx.store, args.tag_id)
}

fn tag_move(cx: &mut ToolContext<'_>, args: MoveTagArgs) -> Result<TagChangedView, ToolError> {
    cx.store.move_tag(&args.tag_id, args.parent_id.as_deref())?;
    changed(cx.store, args.tag_id)
}

fn tag_archive(cx: &mut ToolContext<'_>, args: TagIdArgs) -> Result<TagChangedView, ToolError> {
    cx.store.archive_tag(&args.tag_id)?;
    changed(cx.store, args.tag_id)
}

fn tag_merge(cx: &mut ToolContext<'_>, args: MergeTagArgs) -> Result<TagChangedView, ToolError> {
    cx.store.merge_tag(&args.from_id, &args.into_id)?;
    changed(cx.store, args.from_id)
}

fn tag_apply(cx: &mut ToolContext<'_>, args: ApplyTagArgs) -> Result<TagLinkView, ToolError> {
    let tag_id = match (args.tag_id, args.path) {
        (Some(tag_id), None) => {
            cx.store.apply_tag(&args.target_id, &tag_id)?;
            tag_id
        }
        (None, Some(path)) => {
            cx.store
                .apply_tag_at_path(&args.target_id, &path, args.create.unwrap_or(false))?
        }
        _ => return Err(ToolError::invalid("give exactly one of tag_id or path")),
    };
    Ok(TagLinkView {
        target_id: args.target_id,
        tag_id,
    })
}

fn tag_remove(cx: &mut ToolContext<'_>, args: RemoveTagArgs) -> Result<TagLinkView, ToolError> {
    let tag_id = resolve_tag(cx.store, args.tag_id, args.path, false)?;
    cx.store.remove_tag(&args.target_id, &tag_id)?;
    Ok(TagLinkView {
        target_id: args.target_id,
        tag_id,
    })
}

fn tags_items(cx: &mut ToolContext<'_>, args: TagItemsArgs) -> Result<TagItemsView, ToolError> {
    let tag_id = resolve_tag(cx.store, args.tag_id, args.path, false)?;
    let items = cx.store.tag_items(&tag_id)?;
    Ok(TagItemsView {
        tag_id,
        items: items.into_iter().map(TaggedItemView::from).collect(),
    })
}

fn tags_untagged(cx: &mut ToolContext<'_>) -> Result<UntaggedView, ToolError> {
    let items = cx.store.untagged_items()?;
    Ok(UntaggedView {
        items: items.into_iter().map(TaggedItemView::from).collect(),
    })
}

fn tags_of(cx: &mut ToolContext<'_>, args: TargetArgs) -> Result<TargetTagsView, ToolError> {
    let tags = cx.store.tags_of(&args.target_id)?;
    Ok(TargetTagsView {
        target_id: args.target_id,
        tags: tags.into_iter().map(TagView::from).collect(),
    })
}

/// Exactly one of `tag_id` or `path` names the tag.
pub(crate) fn resolve_tag(
    store: &mut Store,
    tag_id: Option<String>,
    path: Option<String>,
    create: bool,
) -> Result<String, ToolError> {
    match (tag_id, path) {
        (Some(id), None) => Ok(id),
        (None, Some(path)) => Ok(store.tag_id_for_path(&path, create)?),
        _ => Err(ToolError::invalid("give exactly one of tag_id or path")),
    }
}

fn changed(store: &mut Store, tag_id: String) -> Result<TagChangedView, ToolError> {
    let path = store.tag_path(&tag_id)?;
    Ok(TagChangedView { tag_id, path })
}
