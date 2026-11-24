//! The component contract, core side (#153). A component is a content-backed item a `node`
//! record places on a board. Each kind declares here, in one place, what the core needs to know:
//! where its content lives, its sizes, what it adds to `library`, `search` and tags, which drops
//! and pastes create it, and how it copies. The tools side (`morgan-tools/src/components.rs`)
//! declares its MCP tools and `board.read` summary; the UI side is `ui/src/board/components/`.
//!
//! A node whose kind is not listed here belongs to a newer build: the core skips it (no
//! placement, no index row) and leaves its record alone. `docs/architecture.md`, "Adding a
//! component kind", walks through adding one.

use crate::board::NodeKind;

/// Where a component's content lives.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ContentSource {
    /// An Automerge doc in `docs`: its schema.
    Automerge(Schema),
    /// A content-addressed file in the blob store (#145); `content_id` is its hash.
    Blob,
    /// A small Automerge doc holding a pipeline config (Source → Transform → Frame, see
    /// `docs/ideas/embeds.md`); the frames it yields are derived, not stored.
    DataSource,
    /// No content: `content_id` points elsewhere (a session's id, a `terminals` row).
    None,
}

/// The shape an Automerge content doc starts with. Every peer creates the same containers up
/// front, so two never create one lazily at once (Automerge would keep only one of them).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Schema {
    /// The Text field holding its plain text (a doc's `title`, a post-it's `text`).
    pub text_field: &'static str,
    /// Map fields it starts with.
    pub maps: &'static [&'static str],
    /// List fields it starts with.
    pub lists: &'static [&'static str],
}

/// What a copy of the item does with its content.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CopyMode {
    /// The copy points at the same content, like a doc placed on two boards.
    Shared,
    /// The content belongs to its one node: a copy gets its own duplicate, and removing the node
    /// archives the content with it (a post-it).
    Duplicate,
}

/// What a component adds to the derived indexes. `tags` decides which docs get taggings and index
/// rows; `library` and `search` are declarations for now (every tagged kind gets both rows).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Indexing {
    /// A `library` row (Home, the knowledge list).
    pub library: bool,
    /// A `search` row (`knowledge_search`).
    pub search: bool,
    /// Its content carries `tag_ids` and gets `taggings` rows.
    pub tags: bool,
}

/// Which drops and pastes create the component. Empty for the kinds that exist today.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Creates {
    pub mime_types: &'static [&'static str],
    pub extensions: &'static [&'static str],
    pub url_patterns: &'static [&'static str],
}

impl Creates {
    pub const NOTHING: Creates = Creates {
        mime_types: &[],
        extensions: &[],
        url_patterns: &[],
    };
}

/// A width and height in board px.
pub type Size = (f64, f64);

/// One component kind.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ComponentSpec {
    pub kind: NodeKind,
    /// The `kind` value on the node record and, for Automerge content, on the content doc.
    pub name: &'static str,
    /// What messages call it: "document", "note".
    pub noun: &'static str,
    pub content: ContentSource,
    /// The size a new node gets (the "minimized" size in the UI) and the expanded default.
    pub minimized: Size,
    pub expanded: Size,
    /// Resizing never goes under it.
    pub minimum: Size,
    pub indexing: Indexing,
    pub creates: Creates,
    pub copy: CopyMode,
    /// An agent may create it with `node.create` / `items.create`; otherwise the app places it.
    pub agent_creatable: bool,
}

impl ComponentSpec {
    /// The content doc's schema, for Automerge content.
    pub fn schema(&self) -> Option<Schema> {
        match self.content {
            ContentSource::Automerge(schema) => Some(schema),
            _ => None,
        }
    }

    /// The content doc's text field, for Automerge content.
    pub fn text_field(&self) -> Option<&'static str> {
        self.schema().map(|schema| schema.text_field)
    }
}

const INDEXED: Indexing = Indexing {
    library: true,
    search: true,
    tags: true,
};

/// Every component kind this build knows.
pub const COMPONENTS: &[ComponentSpec] = &[
    ComponentSpec {
        kind: NodeKind::Doc,
        name: "doc",
        noun: "document",
        content: ContentSource::Automerge(Schema {
            text_field: "title",
            maps: &["blocks", "threads"],
            lists: &["tag_ids"],
        }),
        minimized: (290.0, 230.0),
        expanded: (760.0, 600.0),
        minimum: (160.0, 100.0),
        indexing: INDEXED,
        creates: Creates::NOTHING,
        copy: CopyMode::Shared,
        agent_creatable: true,
    },
    ComponentSpec {
        kind: NodeKind::PostIt,
        name: "postit",
        noun: "note",
        content: ContentSource::Automerge(Schema {
            text_field: "text",
            maps: &["threads"],
            lists: &[],
        }),
        minimized: (180.0, 150.0),
        expanded: (360.0, 300.0),
        minimum: (100.0, 80.0),
        indexing: INDEXED,
        creates: Creates::NOTHING,
        copy: CopyMode::Duplicate,
        agent_creatable: true,
    },
    // The 82 px orb and its caption, one fixed size.
    ComponentSpec {
        kind: NodeKind::Session,
        name: "session",
        noun: "session",
        content: ContentSource::None,
        minimized: (148.0, 136.0),
        expanded: (148.0, 136.0),
        minimum: (148.0, 136.0),
        indexing: Indexing {
            library: false,
            search: false,
            tags: false,
        },
        creates: Creates::NOTHING,
        copy: CopyMode::Shared,
        agent_creatable: false,
    },
    // A terminal (#182): fits 80×24 at the default font (13 px, 8 × 16 px cells) inside 8 px of
    // padding and a 24 px header, 120×36 expanded, and 20×5 at the minimum. Its folder lives in a machine-local
    // `terminals` row, never in the board or a CRDT; a copy is a new terminal in the same folder.
    ComponentSpec {
        kind: NodeKind::Terminal,
        name: "terminal",
        noun: "terminal",
        content: ContentSource::None,
        minimized: (656.0, 424.0),
        expanded: (976.0, 616.0),
        minimum: (176.0, 120.0),
        indexing: Indexing {
            library: false,
            search: false,
            tags: false,
        },
        creates: Creates::NOTHING,
        copy: CopyMode::Duplicate,
        agent_creatable: false,
    },
    // A todo list (#167): a title and items in an Automerge doc (`todo.rs`). Its content belongs
    // to its one node, like a post-it; it is tagged, listed in `library` and searched.
    ComponentSpec {
        kind: NodeKind::Todo,
        name: "todo",
        noun: "todo list",
        content: ContentSource::Automerge(Schema {
            text_field: "title",
            maps: &["items"],
            lists: &["tag_ids"],
        }),
        minimized: (260.0, 200.0),
        expanded: (360.0, 420.0),
        minimum: (180.0, 120.0),
        indexing: INDEXED,
        creates: Creates::NOTHING,
        copy: CopyMode::Duplicate,
        agent_creatable: true,
    },
];

/// The spec for a node record's `kind`, or `None` for a kind this build does not know.
pub fn component(name: &str) -> Option<&'static ComponentSpec> {
    COMPONENTS.iter().find(|spec| spec.name == name)
}

/// The spec of a known kind.
pub fn spec_of(kind: NodeKind) -> &'static ComponentSpec {
    COMPONENTS
        .iter()
        .find(|spec| spec.kind == kind)
        .expect("every NodeKind has a component spec")
}

/// A known kind whose node points at a content doc in `docs` (not a session or a terminal).
pub fn has_content_doc(name: &str) -> bool {
    component(name).is_some_and(|spec| spec.content != ContentSource::None)
}

/// A known kind whose content belongs to its one node (see [`CopyMode::Duplicate`]).
pub fn owns_content(name: &str) -> bool {
    component(name).is_some_and(|spec| spec.copy == CopyMode::Duplicate)
}

/// A `docs.kind` that carries `tag_ids` and gets taggings: boards, and the tagged component kinds.
pub fn is_item_kind(kind: &str) -> bool {
    kind == "board" || component(kind).is_some_and(|spec| spec.indexing.tags)
}

/// [`is_item_kind`] as an SQL list, for `kind IN …`: `('board', 'doc', 'postit')`.
pub fn item_kinds_sql() -> String {
    let kinds: Vec<String> = std::iter::once("board")
        .chain(
            COMPONENTS
                .iter()
                .filter(|spec| spec.indexing.tags)
                .map(|spec| spec.name),
        )
        .map(|kind| format!("'{kind}'"))
        .collect();
    format!("({})", kinds.join(", "))
}

/// The `docs.kind` values of Automerge component content: `('doc', 'postit')`.
pub fn content_kinds_sql() -> String {
    let kinds: Vec<String> = COMPONENTS
        .iter()
        .filter(|spec| matches!(spec.content, ContentSource::Automerge(_)))
        .map(|spec| format!("'{}'", spec.name))
        .collect();
    format!("({})", kinds.join(", "))
}
