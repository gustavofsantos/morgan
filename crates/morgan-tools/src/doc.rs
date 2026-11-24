use std::collections::BTreeMap;

use morgan_core::{
    Error, Result,
    blocks::{Attr, BlockType},
    board::Content,
    doc_link::{doc_link, resolve_doc_ref},
    doc_markdown::doc_markdown,
};
use rmcp::schemars;
use serde::{Deserialize, Serialize};

use crate::presence::{DocPresence, PublishPresence};
use crate::registry::{Tool, ToolContext, ToolError};

/// Reads a `doc_id` that may be a document link (#191) as the plain ID.
pub(crate) fn doc_ref<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> std::result::Result<String, D::Error> {
    let reference = String::deserialize(deserializer)?;
    resolve_doc_ref(&reference).map_err(serde::de::Error::custom)
}

#[derive(Deserialize, schemars::JsonSchema)]
pub(crate) struct DocArgs {
    /// Document ID, or its link (`morgan://doc/<id>`) as copied in the app.
    #[serde(deserialize_with = "doc_ref")]
    #[schemars(with = "String")]
    pub(crate) doc_id: String,
}

#[derive(Deserialize, schemars::JsonSchema)]
pub(crate) struct ReadArgs {
    /// Document ID, or its link (`morgan://doc/<id>`) as copied in the app.
    #[serde(deserialize_with = "doc_ref")]
    #[schemars(with = "String")]
    pub(crate) doc_id: String,
    /// `blocks` (default): ID-addressed blocks to patch. `markdown`: the document compiled to
    /// Markdown, to read or summarise; it has no block IDs, so read `blocks` before a `doc.patch`.
    #[serde(default)]
    pub(crate) format: DocFormat,
}

#[derive(Deserialize, schemars::JsonSchema, Default)]
#[serde(rename_all = "snake_case")]
pub(crate) enum DocFormat {
    #[default]
    Blocks,
    Markdown,
}

#[derive(Deserialize, schemars::JsonSchema)]
pub(crate) struct PatchArgs {
    /// Document ID, or its link (`morgan://doc/<id>`) as copied in the app.
    #[serde(deserialize_with = "doc_ref")]
    #[schemars(with = "String")]
    pub(crate) doc_id: String,
    /// Revision returned by doc.read. More recent edits merge with this patch.
    pub(crate) base_heads: Vec<String>,
    pub(crate) ops: Vec<DocOp>,
    /// Writer name shown in the editor. Defaults to "Agent".
    pub(crate) author: Option<String>,
}

#[derive(Deserialize, schemars::JsonSchema)]
#[serde(rename_all = "snake_case")]
pub(crate) enum DocBlockType {
    Paragraph,
    Heading,
    ListItem,
    Code,
    Quote,
    Table,
    Callout,
    Question,
    Decision,
    AgentNote,
}

impl From<DocBlockType> for BlockType {
    fn from(value: DocBlockType) -> Self {
        match value {
            DocBlockType::Paragraph => Self::Paragraph,
            DocBlockType::Heading => Self::Heading,
            DocBlockType::ListItem => Self::ListItem,
            DocBlockType::Code => Self::Code,
            DocBlockType::Quote => Self::Quote,
            DocBlockType::Table => Self::Table,
            DocBlockType::Callout => Self::Callout,
            DocBlockType::Question => Self::Question,
            DocBlockType::Decision => Self::Decision,
            DocBlockType::AgentNote => Self::AgentNote,
        }
    }
}

#[derive(Deserialize, Serialize, schemars::JsonSchema)]
#[serde(untagged)]
pub(crate) enum Attribute {
    Bool(bool),
    Int(i64),
    Text(String),
}

impl From<Attribute> for Attr {
    fn from(value: Attribute) -> Self {
        match value {
            Attribute::Bool(value) => Self::Bool(value),
            Attribute::Int(value) => Self::Int(value),
            Attribute::Text(value) => Self::Str(value),
        }
    }
}

impl From<Attr> for Attribute {
    fn from(value: Attr) -> Self {
        match value {
            Attr::Bool(value) => Self::Bool(value),
            Attr::Int(value) => Self::Int(value),
            Attr::Str(value) => Self::Text(value),
        }
    }
}

#[derive(Deserialize, schemars::JsonSchema)]
#[serde(rename_all = "snake_case")]
pub(crate) enum MarkKind {
    Bold,
    Italic,
    Code,
    Link,
}

impl MarkKind {
    fn as_str(&self) -> &'static str {
        match self {
            Self::Bold => "bold",
            Self::Italic => "italic",
            Self::Code => "code",
            Self::Link => "link",
        }
    }
}

#[derive(Deserialize, schemars::JsonSchema)]
#[serde(tag = "op", rename_all = "snake_case")]
pub(crate) enum DocOp {
    Insert {
        after: Option<String>,
        block_type: DocBlockType,
        #[serde(default)]
        text: String,
        #[serde(default)]
        attrs: BTreeMap<String, Attribute>,
    },
    ReplaceText {
        block_id: String,
        /// Unicode scalar offsets. The range is start-inclusive and end-exclusive.
        start: usize,
        end: usize,
        text: String,
    },
    SetMark {
        block_id: String,
        /// Unicode scalar offsets. The range is start-inclusive and end-exclusive.
        start: usize,
        end: usize,
        mark: MarkKind,
        /// Remove the mark when true.
        #[serde(default)]
        remove: bool,
        /// Required for a link unless removing it.
        href: Option<String>,
    },
    Convert {
        block_id: String,
        block_type: DocBlockType,
        #[serde(default)]
        attrs: BTreeMap<String, Attribute>,
    },
    SetAttrs {
        block_id: String,
        attrs: BTreeMap<String, Attribute>,
    },
    Move {
        block_id: String,
        after: Option<String>,
    },
    Archive {
        block_id: String,
    },
    AddColumn {
        block_id: String,
    },
    InsertRow {
        block_id: String,
        after: Option<String>,
    },
    MoveRow {
        block_id: String,
        row_id: String,
        after: Option<String>,
    },
    ArchiveRow {
        block_id: String,
        row_id: String,
    },
    ReplaceCell {
        block_id: String,
        row_id: String,
        column: String,
        start: usize,
        end: usize,
        text: String,
    },
}

impl DocOp {
    /// The blocks this op reads or changes, by id. A block that was archived after the patch's
    /// `base_heads` is the one way a patch loses to a newer edit: the CRDT merges everything else.
    fn target_blocks(&self) -> Vec<&str> {
        match self {
            Self::Insert { after, .. } => after.as_deref().into_iter().collect(),
            Self::Move { block_id, after } => std::iter::once(block_id.as_str())
                .chain(after.as_deref())
                .collect(),
            // Archiving what is already archived is the edit the model asked for.
            Self::Archive { .. } => Vec::new(),
            Self::ReplaceText { block_id, .. }
            | Self::SetMark { block_id, .. }
            | Self::Convert { block_id, .. }
            | Self::SetAttrs { block_id, .. }
            | Self::AddColumn { block_id }
            | Self::InsertRow { block_id, .. }
            | Self::MoveRow { block_id, .. }
            | Self::ArchiveRow { block_id, .. }
            | Self::ReplaceCell { block_id, .. } => vec![block_id.as_str()],
        }
    }

    #[expect(
        clippy::too_many_lines,
        reason = "legacy: over the complexity limit; shrink it, never grow it"
    )]
    pub(crate) fn apply(self, content: &mut Content, author: &str) -> Result<()> {
        match self {
            Self::Insert {
                after,
                block_type,
                text,
                mut attrs,
            } => {
                let kind = BlockType::from(block_type);
                let id = content.insert_block(after.as_deref(), kind, &text)?;
                if kind == BlockType::Decision {
                    attrs
                        .entry("status".to_owned())
                        .or_insert_with(|| Attribute::Text("proposed".to_owned()));
                }
                attrs.insert("author".to_owned(), Attribute::Text(author.to_owned()));
                set_attrs(content, &id, attrs)
            }
            Self::ReplaceText {
                block_id,
                start,
                end,
                text,
            } => content.replace_text(&block_id, start, end, &text),
            Self::SetMark {
                block_id,
                start,
                end,
                mark,
                remove,
                href,
            } => {
                let value = match (remove, &mark, href) {
                    (true, _, _) => None,
                    (false, MarkKind::Link, Some(href)) if !href.trim().is_empty() => {
                        Some(Attr::Str(href))
                    }
                    (false, MarkKind::Link, _) => {
                        return Err(Error::InvalidBoardEdit(
                            "link marks require an href".to_owned(),
                        ));
                    }
                    _ => Some(Attr::Bool(true)),
                };
                content.set_block_mark(&block_id, start, end, mark.as_str(), value)
            }
            Self::Convert {
                block_id,
                block_type,
                mut attrs,
            } => {
                let kind = BlockType::from(block_type);
                content.convert_block(&block_id, kind)?;
                if kind == BlockType::AgentNote {
                    attrs
                        .entry("author".to_owned())
                        .or_insert_with(|| Attribute::Text(author.to_owned()));
                }
                if kind == BlockType::Decision {
                    attrs
                        .entry("status".to_owned())
                        .or_insert_with(|| Attribute::Text("proposed".to_owned()));
                }
                set_attrs(content, &block_id, attrs)
            }
            Self::SetAttrs { block_id, attrs } => set_attrs(content, &block_id, attrs),
            Self::Move { block_id, after } => content.move_block(&block_id, after.as_deref()),
            Self::Archive { block_id } => content.archive_block(&block_id),
            Self::AddColumn { block_id } => content.add_table_column(&block_id).map(|_| ()),
            Self::InsertRow { block_id, after } => content
                .insert_table_row(&block_id, after.as_deref())
                .map(|_| ()),
            Self::MoveRow {
                block_id,
                row_id,
                after,
            } => content.move_table_row(&block_id, &row_id, after.as_deref()),
            Self::ArchiveRow { block_id, row_id } => content.archive_table_row(&block_id, &row_id),
            Self::ReplaceCell {
                block_id,
                row_id,
                column,
                start,
                end,
                text,
            } => content.replace_table_cell(&block_id, &row_id, &column, start, end, &text),
        }
    }
}

fn set_attrs(content: &mut Content, id: &str, attrs: BTreeMap<String, Attribute>) -> Result<()> {
    for (key, value) in attrs {
        if key == "status"
            && !matches!(&value, Attribute::Text(status) if status == "proposed" || status == "accepted")
        {
            return Err(Error::InvalidBoardEdit(
                "status must be proposed or accepted".to_owned(),
            ));
        }
        content.set_attr(id, &key, value.into())?;
    }
    Ok(())
}

#[derive(Serialize, schemars::JsonSchema)]
pub(crate) struct DocView {
    doc_id: String,
    /// The document's link (`morgan://doc/<id>`): what a person pastes to point at it.
    link: String,
    title: String,
    heads: Vec<String>,
    /// The blocks, unless `doc.read` was asked for `markdown`.
    #[serde(skip_serializing_if = "Option::is_none")]
    blocks: Option<Vec<BlockView>>,
    /// The document as Markdown, only when `doc.read` was asked for it.
    #[serde(skip_serializing_if = "Option::is_none")]
    markdown: Option<String>,
    threads: Vec<ThreadView>,
    /// Only on a `doc.patch` result, and only when an op named a block that is no longer in the
    /// document: someone archived it after `base_heads`, so the edit has no visible effect.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    conflicts: Vec<PatchConflict>,
}

/// An op of a patch that lost to a newer edit.
#[derive(Serialize, schemars::JsonSchema)]
struct PatchConflict {
    block_id: String,
    /// What happened and what to do next.
    reason: String,
}

#[derive(Serialize, schemars::JsonSchema)]
struct BlockView {
    id: String,
    #[serde(rename = "type")]
    block_type: &'static str,
    attrs: BTreeMap<String, Attribute>,
    text: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    marks: Vec<MarkView>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    columns: Vec<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    rows: Vec<RowView>,
}

#[derive(Serialize, schemars::JsonSchema)]
struct MarkView {
    name: String,
    start: usize,
    end: usize,
    value: Attribute,
}

#[derive(Serialize, schemars::JsonSchema)]
struct RowView {
    id: String,
    cells: BTreeMap<String, String>,
}

impl DocView {
    pub(crate) fn from_content(mut content: Content) -> Result<Self> {
        let blocks = content
            .blocks()
            .into_iter()
            .map(|block| {
                let columns = if block.block_type == BlockType::Table {
                    content.table_columns(&block.id)?
                } else {
                    Vec::new()
                };
                let marks = if block.text.is_empty() {
                    Vec::new()
                } else {
                    content
                        .block_marks(&block.id)?
                        .into_iter()
                        .map(|mark| MarkView {
                            name: mark.name,
                            start: mark.start,
                            end: mark.end,
                            value: mark.value.into(),
                        })
                        .collect()
                };
                Ok(BlockView {
                    id: block.id,
                    block_type: block.block_type.as_str(),
                    attrs: block
                        .attrs
                        .into_iter()
                        .map(|(key, value)| (key, value.into()))
                        .collect(),
                    text: block.text,
                    marks,
                    columns,
                    rows: block
                        .rows
                        .into_iter()
                        .map(|row| RowView {
                            id: row.id,
                            cells: row.cells.into_iter().collect(),
                        })
                        .collect(),
                })
            })
            .collect::<Result<_>>()?;
        Ok(Self {
            doc_id: content.id().to_owned(),
            link: doc_link(content.id()),
            title: content.text(),
            heads: content.heads(),
            blocks: Some(blocks),
            markdown: None,
            conflicts: Vec::new(),
            threads: content
                .threads()
                .into_iter()
                .map(ThreadView::from)
                .collect(),
        })
    }
}

#[derive(Serialize, Deserialize, schemars::JsonSchema)]
pub(crate) struct Anchor {
    /// Document ID, or its link (`morgan://doc/<id>`) as copied in the app.
    #[serde(deserialize_with = "doc_ref")]
    #[schemars(with = "String")]
    pub(crate) document: String,
    block: Option<String>,
    quote: Option<String>,
}

#[derive(Deserialize, schemars::JsonSchema)]
pub(crate) struct CommentArgs {
    pub(crate) anchor: Anchor,
    pub(crate) body: String,
}

impl Anchor {
    pub(crate) fn capture(
        self,
        content: &Content,
    ) -> (
        morgan_core::threads::ThreadAnchor,
        morgan_core::threads::ThreadContext,
    ) {
        let block = self
            .block
            .as_ref()
            .and_then(|id| content.blocks().into_iter().find(|block| &block.id == id));
        let title = content.text();
        let context = morgan_core::threads::ThreadContext {
            label: if title.is_empty() {
                "Untitled document".to_owned()
            } else {
                title
            },
            location: match (&self.block, &self.quote) {
                (_, Some(_)) => "Selected text",
                (Some(_), None) => "Block",
                _ => "Document",
            }
            .to_owned(),
            excerpt: self
                .quote
                .clone()
                .or_else(|| block.map(|block| block.text))
                .unwrap_or_default(),
        };
        let anchor = morgan_core::threads::ThreadAnchor {
            document: self.document,
            block: self.block,
            quote: self.quote,
        };
        (anchor, context)
    }
}

#[derive(Deserialize, schemars::JsonSchema)]
pub(crate) struct ReplyArgs {
    /// Document ID, or its link (`morgan://doc/<id>`) as copied in the app.
    #[serde(deserialize_with = "doc_ref")]
    #[schemars(with = "String")]
    pub(crate) doc_id: String,
    pub(crate) thread_id: String,
    pub(crate) body: String,
}

#[derive(Deserialize, schemars::JsonSchema)]
pub(crate) struct ResolveArgs {
    /// Document ID, or its link (`morgan://doc/<id>`) as copied in the app.
    #[serde(deserialize_with = "doc_ref")]
    #[schemars(with = "String")]
    pub(crate) doc_id: String,
    pub(crate) thread_id: String,
    pub(crate) resolved: bool,
}

#[derive(Serialize, schemars::JsonSchema)]
pub(crate) struct Commented {
    pub(crate) thread_id: String,
}

#[derive(Serialize, schemars::JsonSchema)]
struct ThreadView {
    id: String,
    anchor: Anchor,
    label: String,
    location: String,
    excerpt: String,
    messages: Vec<MessageView>,
    resolved: bool,
    created_at: i64,
    target_missing: bool,
}

#[derive(Serialize, schemars::JsonSchema)]
struct MessageView {
    id: String,
    body: String,
    created_at: i64,
}

impl From<morgan_core::threads::Thread> for ThreadView {
    fn from(thread: morgan_core::threads::Thread) -> Self {
        Self {
            id: thread.id,
            anchor: Anchor {
                document: thread.anchor.document,
                block: thread.anchor.block,
                quote: thread.anchor.quote,
            },
            label: thread.context.label,
            location: thread.context.location,
            excerpt: thread.context.excerpt,
            messages: thread
                .messages
                .into_iter()
                .map(|message| MessageView {
                    id: message.id,
                    body: message.body,
                    created_at: message.created_at,
                })
                .collect(),
            resolved: thread.resolved,
            created_at: thread.created_at,
            target_missing: thread.target_missing,
        }
    }
}

#[derive(Serialize, schemars::JsonSchema)]
struct PresenceList {
    cursors: Vec<DocPresence>,
}

pub(crate) fn register(tools: &mut Vec<Tool>) {
    tools.push(Tool::new(
        "doc.read",
        "Read a document by content ID or link (morgan://doc/<id>): its blocks and revision heads, or with format markdown the document compiled to Markdown",
        doc_read,
    ));
    tools.push(Tool::new(
        "doc.patch",
        "Apply an atomic batch of ID-addressed document edits at base_heads and merge newer work",
        doc_patch,
    ));
    tools.push(Tool::new(
        "doc.comment",
        "Start a comment thread on a document, block, or exact quote",
        doc_comment,
    ));
    tools.push(Tool::new(
        "doc.reply",
        "Append a message to a document comment thread",
        doc_reply,
    ));
    tools.push(Tool::new(
        "doc.resolve",
        "Resolve or reopen a document comment thread",
        doc_resolve,
    ));
    tools.push(Tool::new(
        "doc.presence",
        "Read active cursors and selections on a document; entries expire after five seconds",
        doc_presence,
    ));
    tools.push(Tool::new(
        "doc.set_presence",
        "Report your cursor or selection for five seconds. Refresh while actively editing.",
        doc_set_presence,
    ));
}

fn doc_read(cx: &mut ToolContext<'_>, args: ReadArgs) -> std::result::Result<DocView, ToolError> {
    let content = cx.store.open_doc(&args.doc_id)?;
    let markdown = match args.format {
        DocFormat::Blocks => None,
        DocFormat::Markdown => Some(doc_markdown(&content)?),
    };
    let mut view = DocView::from_content(content)?;
    if markdown.is_some() {
        view.blocks = None;
        view.markdown = markdown;
    }
    Ok(view)
}

fn doc_patch(cx: &mut ToolContext<'_>, args: PatchArgs) -> std::result::Result<DocView, ToolError> {
    // An explicit author wins; otherwise the edit is attributed to whoever is calling.
    let author = args
        .author
        .as_deref()
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .unwrap_or(cx.actor.name());
    let targets: Vec<String> = args
        .ops
        .iter()
        .flat_map(|op| op.target_blocks().into_iter().map(str::to_owned))
        .collect();
    let (_, content) = cx
        .store
        .edit_doc(&args.doc_id, Some(&args.base_heads), |content| {
            args.ops
                .into_iter()
                .try_for_each(|op| op.apply(content, author))
        })?;
    let mut view = DocView::from_content(content)?;
    view.conflicts = lost_blocks(&view, targets);
    Ok(view)
}

fn doc_comment(
    cx: &mut ToolContext<'_>,
    args: CommentArgs,
) -> std::result::Result<Commented, ToolError> {
    let doc_id = args.anchor.document.clone();
    let (thread_id, _) = cx.store.edit_doc(&doc_id, None, |content| {
        let (anchor, context) = args.anchor.capture(content);
        content.create_thread(anchor, context, &args.body)
    })?;
    Ok(Commented { thread_id })
}

fn doc_reply(
    cx: &mut ToolContext<'_>,
    args: ReplyArgs,
) -> std::result::Result<Commented, ToolError> {
    cx.store.edit_doc(&args.doc_id, None, |content| {
        content.reply_thread(&args.thread_id, &args.body)
    })?;
    Ok(Commented {
        thread_id: args.thread_id,
    })
}

fn doc_resolve(
    cx: &mut ToolContext<'_>,
    args: ResolveArgs,
) -> std::result::Result<Commented, ToolError> {
    cx.store.edit_doc(&args.doc_id, None, |content| {
        content.resolve_thread(&args.thread_id, args.resolved)
    })?;
    Ok(Commented {
        thread_id: args.thread_id,
    })
}

fn doc_presence(
    cx: &mut ToolContext<'_>,
    args: DocArgs,
) -> std::result::Result<PresenceList, ToolError> {
    let cursors = cx.store.presence(&args.doc_id)?;
    Ok(PresenceList {
        cursors: cursors.into_iter().map(DocPresence::from).collect(),
    })
}

fn doc_set_presence(
    cx: &mut ToolContext<'_>,
    args: PublishPresence,
) -> std::result::Result<PresenceList, ToolError> {
    let cursor = args.into();
    cx.store.put_presence(&cursor)?;
    let cursors = cx.store.presence(&cursor.doc_id)?;
    Ok(PresenceList {
        cursors: cursors.into_iter().map(DocPresence::from).collect(),
    })
}

/// The target blocks the merged document no longer shows, each once, in the order they were named.
fn lost_blocks(view: &DocView, targets: Vec<String>) -> Vec<PatchConflict> {
    let mut lost: Vec<String> = Vec::new();
    for id in targets {
        if !view.blocks.iter().flatten().any(|block| block.id == id) && !lost.contains(&id) {
            lost.push(id);
        }
    }
    lost.into_iter()
        .map(|block_id| PatchConflict {
            reason: format!(
                "block {block_id} is no longer in the document (it was archived after base_heads), \
                 so this edit has no visible effect. Call doc.read, then patch again at the new heads."
            ),
            block_id,
        })
        .collect()
}
