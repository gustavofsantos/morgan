//! What changed, read from heads: the block-level diff of an agent turn and who is writing right
//! now. Blocks a person and an agent both changed are [`crate::conflicts`].
//!
//! Everything here is derived from the Automerge docs and the `turn_heads` rows
//! ([`crate::attribution`]); `agent_activity` is the only table written, and it is ephemeral like
//! presence.

use std::collections::{BTreeMap, BTreeSet};

use automerge::{AutoCommit, ChangeHash, Patch, PatchAction, Prop};
use rusqlite::params;
use serde::Serialize;

use crate::blocks::{Block, BlockType};
use crate::board::{Board, Content, NodeKind, TrackedDoc, now_ms};
use crate::{Error, Result, Store, replay_doc};

/// How long a write keeps its target marked as being edited.
pub const ACTIVITY_TTL_MS: i64 = 5_000;

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum TargetKind {
    Block,
    Node,
    Connection,
}

impl TargetKind {
    pub(crate) fn from_key(key: &str) -> Option<Self> {
        match key {
            "blocks" => Some(Self::Block),
            "nodes" => Some(Self::Node),
            "connections" => Some(Self::Connection),
            _ => None,
        }
    }
}

pub(crate) fn prop_key(prop: &Prop) -> Option<&str> {
    match prop {
        Prop::Map(key) => Some(key.as_str()),
        Prop::Seq(_) => None,
    }
}

/// The blocks, nodes and connections a set of patches touched.
pub(crate) fn touched_targets(patches: &[Patch]) -> BTreeSet<(TargetKind, String)> {
    let mut out = BTreeSet::new();
    for patch in patches {
        let Some(kind) = patch
            .path
            .first()
            .and_then(|(_, prop)| prop_key(prop))
            .and_then(TargetKind::from_key)
        else {
            continue;
        };
        let id = match patch.path.get(1) {
            Some((_, prop)) => prop_key(prop).map(str::to_owned),
            // The patch is on the collection itself: a new or removed entry.
            None => match &patch.action {
                PatchAction::PutMap { key, .. } | PatchAction::DeleteMap { key } => {
                    Some(key.clone())
                }
                _ => None,
            },
        };
        if let Some(id) = id {
            out.insert((kind, id));
        }
    }
    out
}

/// Marks the targets of a write as being edited by `writer`.
#[expect(
    clippy::too_many_arguments,
    reason = "legacy: over the complexity limit; shrink it, never grow it"
)]
pub(crate) fn record_activity(
    tx: &rusqlite::Transaction<'_>,
    session_id: &str,
    writer: &str,
    doc_id: &str,
    doc: &mut AutoCommit,
    before: &[ChangeHash],
    after: &[ChangeHash],
) -> Result<()> {
    let targets = touched_targets(&doc.diff(before, after));
    let who = ActivityWriter { session_id, writer };
    record_targets(tx, &who, doc_id, targets.iter().map(|(_, id)| id.as_str()))
}

/// The session and name an agent write is shown under in `agent_activity`.
pub(crate) struct ActivityWriter<'a> {
    pub session_id: &'a str,
    pub writer: &'a str,
}

/// Marks `targets` (block, node, connection or board record ids) of `doc_id` as being edited.
pub(crate) fn record_targets<'t>(
    tx: &rusqlite::Transaction<'_>,
    who: &ActivityWriter<'_>,
    doc_id: &str,
    targets: impl IntoIterator<Item = &'t str>,
) -> Result<()> {
    let now = now_ms();
    tx.execute(
        "DELETE FROM agent_activity WHERE updated_at <= ?1",
        [now - ACTIVITY_TTL_MS],
    )?;
    for target in targets {
        tx.execute(
            "INSERT INTO agent_activity (session_id, doc_id, target_id, writer_name, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT (session_id, doc_id, target_id)
             DO UPDATE SET writer_name = excluded.writer_name, updated_at = excluded.updated_at",
            params![who.session_id, doc_id, target, who.writer, now],
        )?;
    }
    Ok(())
}

/// A block or node an agent wrote to a moment ago.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct ActiveWriter {
    pub session_id: String,
    pub doc_id: String,
    /// A block id in a document, a node or connection id on a board.
    pub target_id: String,
    pub writer_name: String,
}

// ----- the diff of a turn -----

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ChangeKind {
    Added,
    Removed,
    Moved,
    Edited,
}

/// One change inside a changed item. Text is the block's text before and after, whole, so the
/// reader can draw the lines.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Edit {
    Block {
        block_id: String,
        change: ChangeKind,
        block_type: String,
        before: Option<String>,
        after: Option<String>,
    },
    /// A document's title, or a post-it's text.
    Text { before: String, after: String },
    Node {
        node_id: String,
        change: ChangeKind,
        /// `doc`, `postit` or `session`; on an op-log board, another item's record type
        /// (`shape`, `text`, `frame`, `group`) with an empty `content_id`.
        node_kind: String,
        content_id: String,
        title: String,
        from: Option<(f64, f64)>,
        to: Option<(f64, f64)>,
        /// What an edit did, on op-log boards; empty (and left out) otherwise.
        #[serde(skip_serializing_if = "Vec::is_empty")]
        aspects: Vec<Aspect>,
    },
    Connection {
        connection_id: String,
        change: ChangeKind,
        /// The item at each end; empty for a free end.
        from_node: String,
        to_node: String,
        label: Option<String>,
        #[serde(skip_serializing_if = "Vec::is_empty")]
        aspects: Vec<Aspect>,
    },
}

/// What an edit to a board item did, read from the fields its ops set (op-log boards only). The
/// UI keeps reading `change`; these say more for readers that want it.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Aspect {
    Moved,
    Resized,
    Restyled,
    TextEdited,
    Rebound,
}

impl Aspect {
    /// The aspect a changed field stands for, if any.
    pub fn of_field(field: &str) -> Option<Self> {
        match field {
            "x" | "y" | "parent" => Some(Self::Moved),
            "w" | "h" | "mode" | "minimized_size" | "expanded_size" => Some(Self::Resized),
            "style" | "rotation" | "z" | "locked" => Some(Self::Restyled),
            "label" | "text" | "title" => Some(Self::TextEdited),
            "from" | "to" => Some(Self::Rebound),
            _ => None,
        }
    }
}

/// Where a changed document sits on a board, so the board can locate it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Placement {
    pub board_id: String,
    pub node_id: String,
}

/// One doc, post-it or board a turn edited.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct ChangedItem {
    pub doc_id: String,
    /// `board`, `doc` or `postit`.
    pub kind: String,
    pub title: String,
    pub placements: Vec<Placement>,
    pub edits: Vec<Edit>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct TurnChanges {
    pub session_id: String,
    pub turn: i64,
    pub items: Vec<ChangedItem>,
}

/// A turn that touched at least one doc.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct TurnSummary {
    pub turn: i64,
    pub docs: usize,
}

fn parse_heads(heads: &[String]) -> Result<Vec<ChangeHash>> {
    heads
        .iter()
        .map(|hash| hash.parse())
        .collect::<std::result::Result<_, _>>()
        .map_err(|_| Error::InvalidBoardEdit("recorded heads are not valid hashes".to_owned()))
}

/// The doc as it was at `heads`; empty heads (a doc the turn created) read as an empty doc.
pub(crate) fn doc_at(doc: &mut AutoCommit, heads: &[ChangeHash]) -> Result<AutoCommit> {
    if heads.is_empty() {
        return Ok(AutoCommit::new());
    }
    Ok(doc.fork_at(heads)?)
}

pub(crate) fn block_text(block: &Block) -> String {
    if block.block_type != BlockType::Table {
        return block.text.clone();
    }
    block
        .rows
        .iter()
        .map(|row| {
            row.cells
                .iter()
                .map(|(_, text)| text.as_str())
                .collect::<Vec<_>>()
                .join(" | ")
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// A todo item's change as a block edit of type `todo_item`, its text prefixed `[x] ` or `[ ] `.
fn diff_todo_items(before: &Content, after: &Content) -> Vec<Edit> {
    let line = |item: &crate::todo::TodoItem| {
        format!("[{}] {}", if item.checked { "x" } else { " " }, item.text)
    };
    let edit = |item: &crate::todo::TodoItem, change, was: Option<String>, now: Option<String>| {
        Edit::Block {
            block_id: item.id.clone(),
            change,
            block_type: "todo_item".to_owned(),
            before: was,
            after: now,
        }
    };
    let old: BTreeMap<String, crate::todo::TodoItem> = before
        .todo_items()
        .into_iter()
        .map(|item| (item.id.clone(), item))
        .collect();
    let new = after.todo_items();
    let mut edits = Vec::new();
    for item in &new {
        match old.get(&item.id) {
            None => edits.push(edit(item, ChangeKind::Added, None, Some(line(item)))),
            Some(prior) => {
                let (was, now) = (line(prior), line(item));
                if was != now {
                    edits.push(edit(item, ChangeKind::Edited, Some(was), Some(now.clone())));
                }
                if prior.order != item.order {
                    edits.push(edit(item, ChangeKind::Moved, Some(now.clone()), Some(now)));
                }
            }
        }
    }
    let kept: BTreeSet<&str> = new.iter().map(|item| item.id.as_str()).collect();
    for item in old.values().filter(|item| !kept.contains(item.id.as_str())) {
        edits.push(edit(item, ChangeKind::Removed, Some(line(item)), None));
    }
    edits
}

fn diff_blocks(before: &Content, after: &Content) -> Vec<Edit> {
    let old: BTreeMap<String, Block> = before
        .blocks()
        .into_iter()
        .map(|block| (block.id.clone(), block))
        .collect();
    let new = after.blocks();
    let mut edits = Vec::new();
    for block in &new {
        let (id, kind) = (block.id.clone(), block.block_type.as_str().to_owned());
        match old.get(&block.id) {
            None => edits.push(Edit::Block {
                block_id: id,
                change: ChangeKind::Added,
                block_type: kind,
                before: None,
                after: Some(block_text(block)),
            }),
            Some(prior) => {
                let (was, now) = (block_text(prior), block_text(block));
                if was != now || prior.block_type != block.block_type {
                    edits.push(Edit::Block {
                        block_id: id.clone(),
                        change: ChangeKind::Edited,
                        block_type: kind.clone(),
                        before: Some(was),
                        after: Some(now.clone()),
                    });
                }
                if prior.order != block.order {
                    edits.push(Edit::Block {
                        block_id: id,
                        change: ChangeKind::Moved,
                        block_type: kind,
                        before: Some(now.clone()),
                        after: Some(now),
                    });
                }
            }
        }
    }
    let kept: BTreeSet<&str> = new.iter().map(|block| block.id.as_str()).collect();
    for block in old.values().filter(|b| !kept.contains(b.id.as_str())) {
        edits.push(Edit::Block {
            block_id: block.id.clone(),
            change: ChangeKind::Removed,
            block_type: block.block_type.as_str().to_owned(),
            before: Some(block_text(block)),
            after: None,
        });
    }
    edits
}

/// The connections an Automerge board turn added, relabelled or removed.
fn diff_connections(old: &Board, new: &Board) -> Vec<Edit> {
    let connection_edit = |connection: &crate::board::Connection, change| Edit::Connection {
        connection_id: connection.id.clone(),
        change,
        from_node: connection.from_node.clone(),
        to_node: connection.to_node.clone(),
        label: connection.label.clone(),
        aspects: Vec::new(),
    };
    let old_connections: BTreeMap<String, _> = old
        .connections()
        .into_iter()
        .map(|c| (c.id.clone(), c))
        .collect();
    let new_connections = new.connections();
    let mut edits = Vec::new();
    for connection in &new_connections {
        let change = match old_connections.get(&connection.id) {
            None => ChangeKind::Added,
            Some(prior) if prior.label != connection.label => ChangeKind::Edited,
            Some(_) => continue,
        };
        edits.push(connection_edit(connection, change));
    }
    let kept: BTreeSet<&str> = new_connections.iter().map(|c| c.id.as_str()).collect();
    for connection in old_connections
        .values()
        .filter(|c| !kept.contains(c.id.as_str()))
    {
        edits.push(connection_edit(connection, ChangeKind::Removed));
    }
    edits
}

impl Store {
    /// The turns of a session that edited something, newest first.
    /// The turns of a session that edited something, newest first. `docs` counts the docs with
    /// recorded heads and the op-log boards the turn wrote ops to.
    pub fn session_turns(&self, session_id: &str) -> Result<Vec<TurnSummary>> {
        let mut statement = self
            .conn
            .prepare("SELECT turn, COUNT(*) FROM turn_heads WHERE session_id = ?1 GROUP BY turn")?;
        let rows = statement.query_map([session_id], |row| {
            Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)? as usize))
        })?;
        let mut turns = crate::board_log::turns::session_board_turns(&self.conn, session_id)?;
        for row in rows {
            let (turn, docs) = row?;
            *turns.entry(turn).or_default() += docs;
        }
        Ok(turns
            .into_iter()
            .rev()
            .map(|(turn, docs)| TurnSummary { turn, docs })
            .collect())
    }

    /// What one turn changed, doc by doc: Automerge docs from the heads recorded before and after
    /// it, op-log boards from the turn's own ops.
    pub fn turn_changes(&mut self, session_id: &str, turn: i64) -> Result<TurnChanges> {
        // Titles and placements come from the derived index.
        self.catch_up_index()?;
        let mut items = Vec::new();
        for recorded in self.turn_heads(session_id, turn)? {
            let before = parse_heads(&recorded.heads_before)?;
            let after = parse_heads(&recorded.heads_after)?;
            if let Some(item) = self.changed_item(&recorded.doc_id, &before, &after)? {
                items.push(item);
            }
        }
        items.extend(self.op_board_changes(&crate::attribution::turn_message(session_id, turn))?);
        Ok(TurnChanges {
            session_id: session_id.to_owned(),
            turn,
            items,
        })
    }

    fn changed_item(
        &self,
        doc_id: &str,
        before: &[ChangeHash],
        after: &[ChangeHash],
    ) -> Result<Option<ChangedItem>> {
        let mut full = replay_doc(&self.conn, doc_id)?;
        let old = doc_at(&mut full, before)?;
        let new = doc_at(&mut full, after)?;
        let kind: String =
            self.conn
                .query_row("SELECT kind FROM docs WHERE id = ?1", [doc_id], |row| {
                    row.get(0)
                })?;
        let (title, edits) = if kind == "board" {
            let old = Board {
                tracked: TrackedDoc::loaded(doc_id.to_owned(), old),
            };
            let new = Board {
                tracked: TrackedDoc::loaded(doc_id.to_owned(), new),
            };
            (new.title(), self.diff_board(&old, &new))
        } else {
            let old = Content {
                tracked: TrackedDoc::loaded(doc_id.to_owned(), old),
            };
            let new = Content {
                tracked: TrackedDoc::loaded(doc_id.to_owned(), new),
            };
            let mut edits = Vec::new();
            match new.kind() {
                Some(NodeKind::Doc) => {
                    if old.title() != new.title() {
                        edits.push(Edit::Text {
                            before: old.title(),
                            after: new.title(),
                        });
                    }
                    edits.extend(diff_blocks(&old, &new));
                }
                Some(NodeKind::Todo) => {
                    if old.title() != new.title() {
                        edits.push(Edit::Text {
                            before: old.title(),
                            after: new.title(),
                        });
                    }
                    edits.extend(diff_todo_items(&old, &new));
                }
                _ => {
                    if old.text() != new.text() {
                        edits.push(Edit::Text {
                            before: old.text(),
                            after: new.text(),
                        });
                    }
                }
            }
            (new.title(), edits)
        };
        if edits.is_empty() {
            return Ok(None);
        }
        let mut statement = self.conn.prepare(
            "SELECT board_id, node_id FROM placements WHERE content_id = ?1 ORDER BY board_id, node_id",
        )?;
        let placements = statement
            .query_map([doc_id], |row| {
                Ok(Placement {
                    board_id: row.get(0)?,
                    node_id: row.get(1)?,
                })
            })?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        Ok(Some(ChangedItem {
            doc_id: doc_id.to_owned(),
            kind,
            title,
            placements,
            edits,
        }))
    }

    pub(crate) fn content_title(&self, content_id: &str) -> String {
        self.conn
            .query_row(
                "SELECT title FROM library WHERE content_id = ?1",
                [content_id],
                |row| row.get(0),
            )
            .or_else(|_| self.session(content_id).map(|session| session.title))
            .unwrap_or_default()
    }

    fn diff_board(&self, old: &Board, new: &Board) -> Vec<Edit> {
        let was: BTreeMap<String, _> = old
            .nodes()
            .into_iter()
            .map(|node| (node.id.clone(), node))
            .collect();
        let now = new.nodes();
        let mut edits = Vec::new();
        for node in &now {
            let node_kind = node.kind.as_str().to_owned();
            let title = self.content_title(&node.content_id);
            let (id, content_id) = (node.id.clone(), node.content_id.clone());
            match was.get(&node.id) {
                None => edits.push(Edit::Node {
                    node_id: id,
                    change: ChangeKind::Added,
                    node_kind,
                    content_id,
                    title,
                    from: None,
                    to: Some((node.x, node.y)),
                    aspects: Vec::new(),
                }),
                Some(prior) if (prior.x, prior.y) != (node.x, node.y) => edits.push(Edit::Node {
                    node_id: id,
                    change: ChangeKind::Moved,
                    node_kind,
                    content_id,
                    title,
                    from: Some((prior.x, prior.y)),
                    to: Some((node.x, node.y)),
                    aspects: Vec::new(),
                }),
                Some(_) => {}
            }
        }
        let kept: BTreeSet<&str> = now.iter().map(|node| node.id.as_str()).collect();
        for node in was.values().filter(|n| !kept.contains(n.id.as_str())) {
            edits.push(Edit::Node {
                node_id: node.id.clone(),
                change: ChangeKind::Removed,
                node_kind: node.kind.as_str().to_owned(),
                content_id: node.content_id.clone(),
                title: self.content_title(&node.content_id),
                from: Some((node.x, node.y)),
                to: None,
                aspects: Vec::new(),
            });
        }
        edits.extend(diff_connections(old, new));
        edits
    }

    /// The blocks and nodes agents wrote to in the last few seconds.
    pub fn active_writers(&self) -> Result<Vec<ActiveWriter>> {
        let mut statement = self.conn.prepare(
            "SELECT session_id, doc_id, target_id, writer_name FROM agent_activity
             WHERE updated_at > ?1 ORDER BY session_id, doc_id, target_id",
        )?;
        let rows = statement.query_map([now_ms() - ACTIVITY_TTL_MS], |row| {
            Ok(ActiveWriter {
                session_id: row.get(0)?,
                doc_id: row.get(1)?,
                target_id: row.get(2)?,
                writer_name: row.get(3)?,
            })
        })?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }
}
