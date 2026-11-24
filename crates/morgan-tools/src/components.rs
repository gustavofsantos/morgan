//! The component contract, tools side (#153): for each component kind of the core registry
//! (`morgan-core/src/components.rs`), its typed MCP tools and what `board.read` says about it.
//! A node whose kind has no entry here is skipped by `board.read`.

use morgan_core::Store;
use morgan_core::board::NodeKind;

/// What the tools know about one component kind.
pub(crate) struct ComponentTools {
    pub kind: NodeKind,
    /// The tools that act on this kind's content, besides the generic board and item tools.
    pub tools: &'static [&'static str],
    /// The node's `text` in `board.read`, from its `content_id`.
    pub summary: fn(&Store, &str) -> String,
    /// Whether `board.read` shows the node's `content_id`. A terminal's is not shown: agents see
    /// a terminal's kind, position and size only (#180).
    pub shows_content: bool,
}

/// The content's plain text: a document's title, a post-it's text.
fn content_text(store: &Store, content_id: &str) -> String {
    store.content_text(content_id).unwrap_or_default()
}

/// A todo list's title and how far along it is: `Launch (1 of 3 done)`.
fn todo_summary(store: &Store, content_id: &str) -> String {
    let Ok(content) = store.open_todo(content_id) else {
        return String::new();
    };
    let (done, total) = content.todo_progress();
    format!("{} ({done} of {total} done)", content.title())
}

/// A session node shows no text in `board.read`; `session.*` tools read the session. A terminal
/// shows none either: no title, folder or screen (#180).
fn no_text(_: &Store, _: &str) -> String {
    String::new()
}

pub(crate) const COMPONENT_TOOLS: &[ComponentTools] = &[
    ComponentTools {
        kind: NodeKind::Doc,
        tools: &[
            "doc.read",
            "doc.patch",
            "doc.comment",
            "doc.reply",
            "doc.resolve",
            "doc.presence",
            "doc.set_presence",
        ],
        summary: content_text,
        shows_content: true,
    },
    ComponentTools {
        kind: NodeKind::PostIt,
        tools: &["postit.create", "postit.promote"],
        summary: content_text,
        shows_content: true,
    },
    ComponentTools {
        kind: NodeKind::Session,
        tools: &[],
        summary: no_text,
        shows_content: true,
    },
    ComponentTools {
        kind: NodeKind::Todo,
        tools: &["todo.read", "todo.add", "todo.update", "todo.create"],
        summary: todo_summary,
        shows_content: true,
    },
    // Agents cannot use or read a terminal (#180): no tools, and nothing but its box.
    ComponentTools {
        kind: NodeKind::Terminal,
        tools: &[],
        summary: no_text,
        shows_content: false,
    },
];

/// The entry for a node record's `kind`; `None` for a kind this build does not know.
pub(crate) fn component_tools(kind: &str) -> Option<&'static ComponentTools> {
    let spec = morgan_core::components::component(kind)?;
    COMPONENT_TOOLS.iter().find(|entry| entry.kind == spec.kind)
}

/// The `content_id` `board.read` shows for a node of `kind`: empty for a kind that hides it.
pub(crate) fn shown_content_id(kind: &str, content_id: String) -> String {
    match component_tools(kind) {
        Some(entry) if !entry.shows_content => String::new(),
        _ => content_id,
    }
}
