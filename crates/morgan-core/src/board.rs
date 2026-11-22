//! Boards and their content docs as Automerge documents.
//!
//! Board doc: `{ meta: {title}, nodes: {<id>: Node}, connections: {} }`.
//! Nodes live in a map keyed by id (not a list), so moving one is a field
//! update and never a delete + reinsert (see the CRDT spike, 2026-11-20).
//! Each node points at its own content doc by `content_id`.

use std::collections::HashMap;

use automerge::{
    AutoCommit, ChangeHash, ObjId, ObjType, ROOT, ReadDoc, ScalarValue, Value,
    transaction::{CommitOptions, Transactable},
};

use crate::fractional::{is_order_key, key_between};
use crate::{Error, Result};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NodeKind {
    Doc,
    PostIt,
    /// An agent session; `content_id` is the session id and there is no content doc.
    Session,
}

impl NodeKind {
    pub fn as_str(self) -> &'static str {
        match self {
            NodeKind::Doc => "doc",
            NodeKind::PostIt => "postit",
            NodeKind::Session => "session",
        }
    }

    fn parse(value: &str) -> Option<Self> {
        match value {
            "doc" => Some(NodeKind::Doc),
            "postit" => Some(NodeKind::PostIt),
            "session" => Some(NodeKind::Session),
            _ => None,
        }
    }

    /// Size a new node gets: the "minimized" default from the UI canvases.
    pub fn default_size(self) -> (f64, f64) {
        match self {
            NodeKind::Doc => (290.0, 230.0),
            NodeKind::PostIt => (180.0, 150.0),
            NodeKind::Session => (148.0, 136.0),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NodeMode {
    Minimized,
    Expanded,
}

impl NodeMode {
    pub fn as_str(self) -> &'static str {
        match self {
            NodeMode::Minimized => "minimized",
            NodeMode::Expanded => "expanded",
        }
    }

    fn parse(value: &str) -> Option<Self> {
        match value {
            "minimized" => Some(NodeMode::Minimized),
            "expanded" => Some(NodeMode::Expanded),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Node {
    pub id: String,
    pub kind: NodeKind,
    pub content_id: String,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    pub mode: NodeMode,
    /// Stacking order as a fractional-index string; higher draws on top.
    pub z: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Connection {
    pub id: String,
    pub from_node: String,
    pub to_node: String,
    pub label: Option<String>,
}

/// An Automerge doc plus the heads already written to the store,
/// so a save appends only what is new.
pub struct TrackedDoc {
    id: String,
    doc: AutoCommit,
    saved_heads: Vec<ChangeHash>,
    is_new: bool,
    /// The change message of an attributed writer (see [`crate::attribution`]).
    message: Option<String>,
}

impl TrackedDoc {
    pub(crate) fn created(id: String, doc: AutoCommit) -> Self {
        Self {
            id,
            doc,
            saved_heads: Vec::new(),
            is_new: true,
            message: None,
        }
        .attributed()
    }

    pub(crate) fn loaded(id: String, mut doc: AutoCommit) -> Self {
        let saved_heads = doc.get_heads();
        Self {
            id,
            doc,
            saved_heads,
            is_new: false,
            message: None,
        }
        .attributed()
    }

    /// Under an active [`crate::attribution::with_attribution`] scope, writes as its actor with
    /// its message. Set before any edit, because an op keeps the actor it was made under.
    fn attributed(mut self) -> Self {
        if let Some(attribution) = crate::attribution::current() {
            let actor = crate::attribution::actor_id(&attribution);
            // `set_actor` closes any pending transaction, so skip it for a doc already made
            // under the actor (see `attribution::new_doc`).
            if *self.doc.get_actor() != actor {
                self.doc.set_actor(actor);
            }
            self.message = Some(attribution.message);
        }
        self
    }

    pub(crate) fn saved_heads(&self) -> &[ChangeHash] {
        &self.saved_heads
    }

    pub(crate) fn heads(&mut self) -> Vec<ChangeHash> {
        self.doc.get_heads()
    }

    /// An independent copy, for staging changes that may be rejected.
    pub(crate) fn clone_of(other: &Self) -> Self {
        Self {
            id: other.id.clone(),
            doc: other.doc.clone(),
            saved_heads: other.saved_heads.clone(),
            is_new: other.is_new,
            message: other.message.clone(),
        }
    }

    pub fn id(&self) -> &str {
        &self.id
    }

    pub fn is_new(&self) -> bool {
        self.is_new
    }

    /// Full document bytes, for handing a replica to the UI.
    pub fn save_full(&mut self) -> Vec<u8> {
        self.doc.save()
    }

    /// Changes not yet in the store; empty when there are none.
    pub(crate) fn unsaved_changes(&mut self) -> Vec<u8> {
        self.doc.save_after(&self.saved_heads)
    }

    /// Applies change blobs from another replica (the UI, another peer) without
    /// storing them. Nothing changes if the blob is malformed or depends on
    /// changes this replica lacks: Automerge would queue such changes silently,
    /// and a later save would then report success without writing them.
    pub(crate) fn apply_incremental(&mut self, bytes: &[u8]) -> Result<()> {
        let mut candidate = self.doc.clone();
        candidate.load_incremental(bytes)?;
        let missing = candidate.get_missing_deps(&[]);
        if !missing.is_empty() {
            return Err(Error::MissingDeps {
                doc_id: self.id.clone(),
                count: missing.len(),
            });
        }
        self.doc = candidate;
        Ok(())
    }

    pub(crate) fn doc(&self) -> &AutoCommit {
        &self.doc
    }

    pub(crate) fn doc_mut(&mut self) -> &mut AutoCommit {
        &mut self.doc
    }

    /// Merges another replica of the same doc into this one.
    #[cfg(test)]
    pub(crate) fn merge_from(&mut self, other: &mut Self) -> Result<()> {
        self.doc.merge(&mut other.doc)?;
        Ok(())
    }

    /// Commits local ops that are still pending, stamped with the current time, so the
    /// change's timestamp (which `updated_at` reads) is when the core wrote it. Automerge
    /// stamps 0 otherwise. A no-op when nothing is pending.
    pub(crate) fn stamp_pending(&mut self) {
        let mut options = CommitOptions::default().with_time(now_ms());
        if let Some(message) = &self.message {
            options = options.with_message(message.clone());
        }
        self.doc.commit_with(options);
    }

    pub(crate) fn mark_saved(&mut self) {
        self.saved_heads = self.doc.get_heads();
        self.is_new = false;
    }
}

pub struct Board {
    pub(crate) tracked: TrackedDoc,
}

impl Board {
    pub(crate) fn create(title: &str) -> Result<Self> {
        let title = clean_title(title)?;
        let mut doc = crate::attribution::new_doc();
        let meta = doc.put_object(ROOT, "meta", ObjType::Map)?;
        doc.put(&meta, "title", title)?;
        doc.put_object(ROOT, "nodes", ObjType::Map)?;
        doc.put_object(ROOT, "connections", ObjType::Map)?;
        Ok(Self {
            tracked: TrackedDoc::created(new_id(), doc),
        })
    }

    /// The Automerge revision of the board, as hex change hashes.
    pub fn heads(&mut self) -> Vec<String> {
        self.tracked
            .heads()
            .iter()
            .map(ToString::to_string)
            .collect()
    }

    pub fn id(&self) -> &str {
        self.tracked.id()
    }

    pub fn tracked_mut(&mut self) -> &mut TrackedDoc {
        &mut self.tracked
    }

    fn nodes_obj(&self) -> Result<ObjId> {
        map_at(&self.tracked.doc, &ROOT, "nodes")
    }

    pub(crate) fn insert_node(
        &mut self,
        kind: NodeKind,
        content_id: &str,
        x: f64,
        y: f64,
    ) -> Result<String> {
        let nodes = self.nodes_obj()?;
        let z = self.next_z();
        let (w, h) = kind.default_size();
        let id = new_id();
        let doc = &mut self.tracked.doc;
        let node = doc.put_object(&nodes, id.as_str(), ObjType::Map)?;
        doc.put(&node, "kind", kind.as_str())?;
        doc.put(&node, "created_at", now_ms())?;
        doc.put(&node, "content_id", content_id)?;
        doc.put(&node, "x", x)?;
        doc.put(&node, "y", y)?;
        doc.put(&node, "w", w)?;
        doc.put(&node, "h", h)?;
        doc.put(&node, "mode", NodeMode::Minimized.as_str())?;
        doc.put(&node, "z", z.as_str())?;
        Ok(id)
    }

    /// Adds a node with a new id that places `content_id` at `source`'s spot, size, mode and
    /// stacking order. Used by `Store::duplicate_board`.
    pub(crate) fn copy_node(&mut self, source: &Node, content_id: &str) -> Result<String> {
        let nodes = self.nodes_obj()?;
        let id = new_id();
        let doc = &mut self.tracked.doc;
        let node = doc.put_object(&nodes, id.as_str(), ObjType::Map)?;
        doc.put(&node, "kind", source.kind.as_str())?;
        doc.put(&node, "created_at", now_ms())?;
        doc.put(&node, "content_id", content_id)?;
        doc.put(&node, "x", source.x)?;
        doc.put(&node, "y", source.y)?;
        doc.put(&node, "w", source.w)?;
        doc.put(&node, "h", source.h)?;
        doc.put(&node, "mode", source.mode.as_str())?;
        doc.put(&node, "z", source.z.as_str())?;
        Ok(id)
    }

    pub fn title(&self) -> String {
        let doc = &self.tracked.doc;
        map_at(doc, &ROOT, "meta")
            .ok()
            .and_then(|meta| get_str(doc, &meta, "title"))
            .unwrap_or_default()
    }

    /// Renames the board. Titles are trimmed; an empty title is refused.
    pub fn set_title(&mut self, title: &str) -> Result<()> {
        let title = clean_title(title)?;
        let meta = self.meta()?;
        if get_str(&self.tracked.doc, &meta, "title").as_deref() != Some(title) {
            self.tracked.doc.put(&meta, "title", title)?;
        }
        Ok(())
    }

    /// Pinned boards are listed first on Home. A board is unpinned until pinned.
    pub fn pinned(&self) -> bool {
        self.meta()
            .ok()
            .and_then(|meta| get_bool(&self.tracked.doc, &meta, "pinned"))
            .unwrap_or(false)
    }

    pub fn set_pinned(&mut self, pinned: bool) -> Result<()> {
        let meta = self.meta()?;
        if self.pinned() != pinned {
            self.tracked.doc.put(&meta, "pinned", pinned)?;
        }
        Ok(())
    }

    /// When the board was archived, in ms since the Unix epoch; `None` while active.
    pub fn archived_at(&self) -> Option<i64> {
        self.meta()
            .ok()
            .and_then(|meta| get_i64(&self.tracked.doc, &meta, "archived_at"))
    }

    /// Archives the board, or restores it. Archiving keeps every node and content doc.
    pub fn set_archived(&mut self, archived: bool) -> Result<()> {
        let meta = self.meta()?;
        match (archived, self.archived_at()) {
            (true, None) => self.tracked.doc.put(&meta, "archived_at", now_ms())?,
            (false, Some(_)) => self.tracked.doc.delete(&meta, "archived_at")?,
            _ => {}
        }
        Ok(())
    }

    /// Active nodes on the board.
    pub fn node_count(&self) -> usize {
        self.nodes().len()
    }

    fn meta(&self) -> Result<ObjId> {
        map_at(&self.tracked.doc, &ROOT, "meta")
    }

    pub fn move_node(&mut self, id: &str, x: f64, y: f64) -> Result<()> {
        validate_position(x, y)?;
        let node = self.active_node(id)?;
        self.tracked.doc.put(&node, "x", x)?;
        self.tracked.doc.put(&node, "y", y)?;
        Ok(())
    }

    /// Changes every active placement of the shared content to render as a document.
    pub(crate) fn promote_content(&mut self, content_id: &str) -> Result<bool> {
        let nodes = self.nodes_obj()?;
        let matching: Vec<String> = self
            .nodes()
            .into_iter()
            .filter(|node| node.content_id == content_id && node.kind == NodeKind::PostIt)
            .map(|node| node.id)
            .collect();
        for id in &matching {
            let node = map_at(&self.tracked.doc, &nodes, id)?;
            self.tracked
                .doc
                .put(&node, "kind", NodeKind::Doc.as_str())?;
        }
        Ok(!matching.is_empty())
    }

    pub fn add_connection(
        &mut self,
        from_node: &str,
        to_node: &str,
        label: Option<&str>,
    ) -> Result<String> {
        if from_node == to_node {
            return Err(Error::InvalidBoardEdit(
                "a connection needs two different nodes".to_owned(),
            ));
        }
        self.active_node(from_node)?;
        self.active_node(to_node)?;
        let doc = &mut self.tracked.doc;
        let connections = map_at(doc, &ROOT, "connections")?;
        let id = new_id();
        let entry = doc.put_object(&connections, id.as_str(), ObjType::Map)?;
        doc.put(&entry, "from_node", from_node)?;
        doc.put(&entry, "to_node", to_node)?;
        if let Some(label) = label {
            doc.put(&entry, "label", label)?;
        }
        Ok(id)
    }

    /// Active connections with two active endpoints, sorted by id.
    pub fn connections(&self) -> Vec<Connection> {
        let doc = &self.tracked.doc;
        let Ok(connections) = map_at(doc, &ROOT, "connections") else {
            return Vec::new();
        };
        let Ok(nodes) = self.nodes_obj() else {
            return Vec::new();
        };
        doc.map_range(&connections, ..)
            .filter_map(|item| {
                let automerge::ValueRef::Object(ObjType::Map) = item.value else {
                    return None;
                };
                let entry = item.id();
                if is_archived(doc, &entry) {
                    return None;
                }
                let from_node = get_str(doc, &entry, "from_node")?;
                let to_node = get_str(doc, &entry, "to_node")?;
                active_node_at(doc, &nodes, &from_node)?;
                active_node_at(doc, &nodes, &to_node)?;
                Some(Connection {
                    id: item.key.into_owned(),
                    from_node,
                    to_node,
                    label: get_str(doc, &entry, "label"),
                })
            })
            .collect()
    }

    fn active_node(&self, id: &str) -> Result<ObjId> {
        active_node_at(&self.tracked.doc, &self.nodes_obj()?, id)
            .ok_or_else(|| Error::InvalidBoardEdit(format!("node {id} is missing or archived")))
    }

    /// Nodes in drawing order (lowest `z` first). Malformed entries are skipped:
    /// a peer with a newer schema must not make the board unreadable.
    pub fn nodes(&self) -> Vec<Node> {
        let Ok(nodes_obj) = self.nodes_obj() else {
            return Vec::new();
        };
        let doc = &self.tracked.doc;
        let mut nodes: Vec<Node> = doc
            .map_range(&nodes_obj, ..)
            .filter_map(|item| {
                let automerge::ValueRef::Object(ObjType::Map) = item.value else {
                    return None;
                };
                let entry = item.id();
                if is_archived(doc, &entry) {
                    return None;
                }
                read_node(doc, item.key.to_string(), &entry)
            })
            .collect();
        nodes.sort_by(|a, b| a.z.cmp(&b.z).then_with(|| a.id.cmp(&b.id)));
        nodes
    }

    /// Archived nodes with when they were archived (0 when the time is unreadable).
    pub(crate) fn archived_nodes(&self) -> Vec<(Node, i64)> {
        let Ok(nodes_obj) = self.nodes_obj() else {
            return Vec::new();
        };
        let doc = &self.tracked.doc;
        doc.map_range(&nodes_obj, ..)
            .filter_map(|item| {
                let automerge::ValueRef::Object(ObjType::Map) = item.value else {
                    return None;
                };
                let entry = item.id();
                if !is_archived(doc, &entry) {
                    return None;
                }
                let at = get_i64(doc, &entry, "archived_at")
                    .or_else(|| get_f64(doc, &entry, "archived_at").map(|at| at as i64))
                    .unwrap_or(0);
                read_node(doc, item.key.to_string(), &entry).map(|node| (node, at))
            })
            .collect()
    }

    fn next_z(&self) -> String {
        self.stack_key(true)
    }

    /// Moves a node above or below all other nodes with one field write.
    pub fn reorder_node(&mut self, id: &str, to_front: bool) -> Result<()> {
        let node = map_at(&self.tracked.doc, &self.nodes_obj()?, id)?;
        let key = self.stack_key(to_front);
        self.tracked.doc.put(node, "z", key.as_str())?;
        Ok(())
    }

    fn stack_key(&self, to_front: bool) -> String {
        let nodes = self.nodes();
        let mut keys = nodes.iter().map(|node| node.z.as_str());
        let key = if to_front {
            key_between(keys.next_back(), None)
        } else {
            key_between(None, keys.next())
        };
        key.expect("board nodes have valid order keys")
    }
}

fn active_node_at(doc: &AutoCommit, nodes: &ObjId, id: &str) -> Option<ObjId> {
    let node = map_at(doc, nodes, id).ok()?;
    (!is_archived(doc, &node)).then_some(node)
}

pub(crate) fn is_archived(doc: &AutoCommit, obj: &ObjId) -> bool {
    doc.get(obj, "archived_at").ok().flatten().is_some_and(|(value, _)| {
        !matches!(value, Value::Scalar(value) if matches!(value.as_ref(), ScalarValue::Null))
    })
}

/// Trims a board title; a title must have text.
pub(crate) fn clean_title(title: &str) -> Result<&str> {
    let title = title.trim();
    if title.is_empty() {
        return Err(Error::InvalidBoardEdit("a board needs a title".to_owned()));
    }
    Ok(title)
}

fn validate_position(x: f64, y: f64) -> Result<()> {
    if x.is_finite() && y.is_finite() {
        Ok(())
    } else {
        Err(Error::InvalidBoardEdit(
            "node coordinates must be finite".to_owned(),
        ))
    }
}

fn read_node(doc: &AutoCommit, id: String, obj: &ObjId) -> Option<Node> {
    let z = get_str(doc, obj, "z")?;
    if !is_order_key(&z) {
        return None;
    }
    Some(Node {
        kind: NodeKind::parse(&get_str(doc, obj, "kind")?)?,
        content_id: get_str(doc, obj, "content_id")?,
        x: get_f64(doc, obj, "x")?,
        y: get_f64(doc, obj, "y")?,
        w: get_f64(doc, obj, "w")?,
        h: get_f64(doc, obj, "h")?,
        mode: NodeMode::parse(&get_str(doc, obj, "mode")?)?,
        z,
        id,
    })
}

/// A node's content: a doc (title for now; blocks arrive in M1.2) or a post-it (text).
pub struct Content {
    pub(crate) tracked: TrackedDoc,
}

impl Content {
    pub(crate) fn create(kind: NodeKind, text: &str) -> Result<Self> {
        if kind == NodeKind::Session {
            return Err(Error::InvalidBoardEdit(
                "a session node has no content doc".to_owned(),
            ));
        }
        let mut doc = crate::attribution::new_doc();
        doc.put(ROOT, "kind", kind.as_str())?;
        doc.put(ROOT, "created_at", now_ms())?;
        let field = Self::text_field(kind);
        let text_obj = doc.put_object(ROOT, field, ObjType::Text)?;
        doc.splice_text(&text_obj, 0, 0, text)?;
        if kind == NodeKind::Doc {
            doc.put_object(ROOT, "blocks", ObjType::Map)?;
            doc.put_object(ROOT, "threads", ObjType::Map)?;
            doc.put_object(ROOT, "tag_ids", ObjType::List)?;
        }
        Ok(Self {
            tracked: TrackedDoc::created(new_id(), doc),
        })
    }

    fn text_field(kind: NodeKind) -> &'static str {
        match kind {
            NodeKind::Doc => "title",
            NodeKind::PostIt | NodeKind::Session => "text",
        }
    }

    /// A content doc another replica created, known to the core only by its changes.
    /// Its id must be a UUIDv7 and its root must name a known kind.
    pub(crate) fn from_incoming(id: &str, bytes: &[u8]) -> Result<Self> {
        let is_v7 = uuid::Uuid::parse_str(id).is_ok_and(|uuid| uuid.get_version_num() == 7);
        if !is_v7 {
            return Err(Error::MalformedDoc(format!(
                "doc id `{id}` is not a UUIDv7"
            )));
        }
        let mut tracked = TrackedDoc::created(id.to_owned(), AutoCommit::new());
        tracked.apply_incremental(bytes)?;
        let content = Self { tracked };
        if content.kind().is_none() {
            return Err(Error::MalformedDoc(format!(
                "new doc `{id}` has no known `kind`"
            )));
        }
        Ok(content)
    }

    /// A content doc rebuilt from a full snapshot, under a fresh actor id.
    #[cfg(test)]
    pub(crate) fn from_snapshot(id: &str, bytes: &[u8]) -> Result<Self> {
        Ok(Self {
            tracked: TrackedDoc::loaded(id.to_owned(), AutoCommit::load(bytes)?),
        })
    }

    pub fn id(&self) -> &str {
        self.tracked.id()
    }

    pub fn tracked_mut(&mut self) -> &mut TrackedDoc {
        &mut self.tracked
    }

    pub fn kind(&self) -> Option<NodeKind> {
        NodeKind::parse(&get_str(&self.tracked.doc, &ROOT, "kind")?)
            .filter(|kind| *kind != NodeKind::Session)
    }

    /// Full text for a document title or a post-it.
    pub fn text(&self) -> String {
        let Some(kind) = self.kind() else {
            return String::new();
        };
        let doc = &self.tracked.doc;
        match doc.get(ROOT, Self::text_field(kind)) {
            Ok(Some((Value::Object(ObjType::Text), obj))) => doc.text(&obj).unwrap_or_default(),
            _ => String::new(),
        }
    }

    /// Doc title, or a post-it's first line.
    pub fn title(&self) -> String {
        self.text().lines().next().unwrap_or_default().to_owned()
    }

    /// Converts a post-it without changing its id; first line becomes title and remaining lines
    /// become the first paragraph block.
    pub fn promote_postit(&mut self) -> Result<bool> {
        if self.kind() != Some(NodeKind::PostIt) {
            return Ok(false);
        }
        let text = self.text();
        let title = text.lines().next().unwrap_or_default();
        let doc = &mut self.tracked.doc;
        doc.put(ROOT, "kind", NodeKind::Doc.as_str())?;
        doc.delete(ROOT, "text")?;
        let title_obj = doc.put_object(ROOT, "title", ObjType::Text)?;
        doc.splice_text(&title_obj, 0, 0, title)?;
        if doc.get(ROOT, "blocks")?.is_none() {
            doc.put_object(ROOT, "blocks", ObjType::Map)?;
        }
        if doc.get(ROOT, "tag_ids")?.is_none() {
            doc.put_object(ROOT, "tag_ids", ObjType::List)?;
        }
        if doc.get(ROOT, "threads")?.is_none() {
            doc.put_object(ROOT, "threads", ObjType::Map)?;
        }
        // Insert through the shared block API after establishing the doc kind and its maps.
        self.insert_block(None, crate::blocks::BlockType::Paragraph, &text)?;
        Ok(true)
    }
}

/// A board with every content doc its nodes point at.
pub struct OpenedBoard {
    pub board: Board,
    pub contents: HashMap<String, Content>,
}

impl OpenedBoard {
    /// Adds a node with a new, empty content doc. Nothing is stored until `Store::save`.
    pub fn add_node(&mut self, kind: NodeKind, x: f64, y: f64) -> String {
        self.create_node(kind, "", x, y)
            .expect("adding to a well-formed board cannot fail")
            .0
    }

    /// Adds a node and content with text. Use `Store::save` to persist both.
    pub fn create_node(
        &mut self,
        kind: NodeKind,
        text: &str,
        x: f64,
        y: f64,
    ) -> Result<(String, String)> {
        validate_position(x, y)?;
        let content = Content::create(kind, text)?;
        let node_id = self.board.insert_node(kind, content.id(), x, y)?;
        let content_id = content.id().to_owned();
        self.contents.insert(content_id.clone(), content);
        Ok((node_id, content_id))
    }
}

pub(crate) fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}

pub(crate) fn new_id() -> String {
    uuid::Uuid::now_v7().to_string()
}

pub(crate) fn map_at(doc: &AutoCommit, parent: &ObjId, key: &str) -> Result<ObjId> {
    match doc.get(parent, key)? {
        Some((Value::Object(ObjType::Map), obj)) => Ok(obj),
        _ => Err(Error::MalformedDoc(format!("missing map `{key}`"))),
    }
}

pub(crate) fn get_str(doc: &AutoCommit, obj: &ObjId, key: &str) -> Option<String> {
    match doc.get(obj, key).ok()?? {
        (Value::Scalar(s), _) => match s.as_ref() {
            ScalarValue::Str(text) => Some(text.to_string()),
            _ => None,
        },
        _ => None,
    }
}

fn get_f64(doc: &AutoCommit, obj: &ObjId, key: &str) -> Option<f64> {
    match doc.get(obj, key).ok()?? {
        (Value::Scalar(s), _) => match s.as_ref() {
            ScalarValue::F64(v) => Some(*v),
            ScalarValue::Int(v) => Some(*v as f64),
            ScalarValue::Uint(v) => Some(*v as f64),
            _ => None,
        },
        _ => None,
    }
}

fn get_bool(doc: &AutoCommit, obj: &ObjId, key: &str) -> Option<bool> {
    match doc.get(obj, key).ok()?? {
        (Value::Scalar(s), _) => match s.as_ref() {
            ScalarValue::Boolean(v) => Some(*v),
            _ => None,
        },
        _ => None,
    }
}

fn get_i64(doc: &AutoCommit, obj: &ObjId, key: &str) -> Option<i64> {
    match doc.get(obj, key).ok()?? {
        (Value::Scalar(s), _) => match s.as_ref() {
            ScalarValue::Int(v) => Some(*v),
            ScalarValue::Uint(v) => i64::try_from(*v).ok(),
            _ => None,
        },
        _ => None,
    }
}
