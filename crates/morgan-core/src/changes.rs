//! What changed, read from heads: the block-level diff of an agent turn, who is writing right now,
//! and blocks that a person and an agent both changed within a short window.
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
/// Two edits to one block this close together are a conflict worth showing.
pub const CONFLICT_WINDOW_MS: i64 = 40_000;
/// Conflicts older than this are not looked for: the log is not replayed for old edits.
const CONFLICT_LOOKBACK_MS: i64 = 10 * 60 * 1000;

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum TargetKind {
    Block,
    Node,
    Connection,
}

impl TargetKind {
    fn from_key(key: &str) -> Option<Self> {
        match key {
            "blocks" => Some(Self::Block),
            "nodes" => Some(Self::Node),
            "connections" => Some(Self::Connection),
            _ => None,
        }
    }
}

fn prop_key(prop: &Prop) -> Option<&str> {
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

/// Blocks a change added: a new entry in the `blocks` map, not an edit inside one.
fn created_blocks(patches: &[Patch]) -> BTreeSet<String> {
    patches
        .iter()
        .filter_map(|patch| match (&patch.path[..], &patch.action) {
            ([(_, prop)], PatchAction::PutMap { key, .. })
                if prop_key(prop).and_then(TargetKind::from_key) == Some(TargetKind::Block) =>
            {
                Some(key.clone())
            }
            _ => None,
        })
        .collect()
}

/// Marks the targets of a write as being edited by `writer`.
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
    let now = now_ms();
    tx.execute(
        "DELETE FROM agent_activity WHERE updated_at <= ?1",
        [now - ACTIVITY_TTL_MS],
    )?;
    for (_, target) in targets {
        tx.execute(
            "INSERT INTO agent_activity (session_id, doc_id, target_id, writer_name, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT (session_id, doc_id, target_id)
             DO UPDATE SET writer_name = excluded.writer_name, updated_at = excluded.updated_at",
            params![session_id, doc_id, target, writer, now],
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
        /// `doc`, `postit` or `session`.
        node_kind: String,
        content_id: String,
        title: String,
        from: Option<(f64, f64)>,
        to: Option<(f64, f64)>,
    },
    Connection {
        connection_id: String,
        change: ChangeKind,
        from_node: String,
        to_node: String,
        label: Option<String>,
    },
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
fn doc_at(doc: &mut AutoCommit, heads: &[ChangeHash]) -> Result<AutoCommit> {
    if heads.is_empty() {
        return Ok(AutoCommit::new());
    }
    Ok(doc.fork_at(heads)?)
}

fn block_text(block: &Block) -> String {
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

impl Store {
    /// The turns of a session that edited something, newest first.
    pub fn session_turns(&self, session_id: &str) -> Result<Vec<TurnSummary>> {
        let mut statement = self.conn.prepare(
            "SELECT turn, COUNT(*) FROM turn_heads WHERE session_id = ?1
             GROUP BY turn ORDER BY turn DESC",
        )?;
        let rows = statement.query_map([session_id], |row| {
            Ok(TurnSummary {
                turn: row.get(0)?,
                docs: row.get::<_, i64>(1)? as usize,
            })
        })?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    /// What one turn changed, doc by doc, read from the heads recorded before and after it.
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

    fn content_title(&self, content_id: &str) -> String {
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
                }),
                Some(prior) if (prior.x, prior.y) != (node.x, node.y) => edits.push(Edit::Node {
                    node_id: id,
                    change: ChangeKind::Moved,
                    node_kind,
                    content_id,
                    title,
                    from: Some((prior.x, prior.y)),
                    to: Some((node.x, node.y)),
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
            });
        }
        let old_connections: BTreeMap<String, _> = old
            .connections()
            .into_iter()
            .map(|c| (c.id.clone(), c))
            .collect();
        let new_connections = new.connections();
        for connection in &new_connections {
            let change = match old_connections.get(&connection.id) {
                None => ChangeKind::Added,
                Some(prior) if prior.label != connection.label => ChangeKind::Edited,
                Some(_) => continue,
            };
            edits.push(Edit::Connection {
                connection_id: connection.id.clone(),
                change,
                from_node: connection.from_node.clone(),
                to_node: connection.to_node.clone(),
                label: connection.label.clone(),
            });
        }
        let kept: BTreeSet<&str> = new_connections.iter().map(|c| c.id.as_str()).collect();
        for connection in old_connections
            .values()
            .filter(|c| !kept.contains(c.id.as_str()))
        {
            edits.push(Edit::Connection {
                connection_id: connection.id.clone(),
                change: ChangeKind::Removed,
                from_node: connection.from_node.clone(),
                to_node: connection.to_node.clone(),
                label: connection.label.clone(),
            });
        }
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

// ----- conflicts -----

/// A block a person and an agent both changed within [`CONFLICT_WINDOW_MS`] of each other.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct BlockConflict {
    /// `<block id>@<agent change hash>`; stable until the conflict is dismissed.
    pub id: String,
    pub doc_id: String,
    pub block_id: String,
    /// The in-app session behind the agent's change; none for `morgan mcp`.
    pub session_id: Option<String>,
    /// The agent's name, as the app shows it.
    pub writer: String,
    /// The block as the agent found it, as the agent left it, as the person left it, and now.
    pub before: String,
    pub agent: String,
    pub person: String,
    pub current: String,
    /// When the later of the two edits happened, in ms.
    pub detected_at: i64,
}

/// Automerge stamps seconds in the UI replica and milliseconds in the core.
fn change_ms(timestamp: i64) -> i64 {
    if timestamp < 100_000_000_000 {
        timestamp * 1000
    } else {
        timestamp
    }
}

struct Touch {
    hash: ChangeHash,
    deps: Vec<ChangeHash>,
    at: i64,
    message: Option<String>,
}

impl Touch {
    fn by_agent(&self) -> bool {
        self.message
            .as_deref()
            .is_some_and(|m| m.starts_with("session:") || m.starts_with("mcp:"))
    }

    fn session(&self) -> Option<(String, i64)> {
        let rest = self.message.as_deref()?.strip_prefix("session:")?;
        let (id, turn) = rest.split_once(" turn:")?;
        Some((id.to_owned(), turn.parse().ok()?))
    }
}

fn block_text_at(doc: &mut AutoCommit, heads: &[ChangeHash], block_id: &str) -> String {
    let Ok(past) = doc_at(doc, heads) else {
        return String::new();
    };
    let content = Content {
        tracked: TrackedDoc::loaded("past".to_owned(), past),
    };
    content
        .blocks()
        .iter()
        .find(|block| block.id == block_id)
        .map(block_text)
        .unwrap_or_default()
}

impl Store {
    /// Blocks of a document that a person and an agent changed within the window, not yet
    /// dismissed. Only recent changes are looked at, so this stays cheap on a long log.
    pub fn doc_conflicts(&self, doc_id: &str) -> Result<Vec<BlockConflict>> {
        let mut doc = replay_doc(&self.conn, doc_id)?;
        let since = now_ms() - CONFLICT_LOOKBACK_MS;
        let recent: Vec<Touch> = doc
            .get_changes(&[])
            .into_iter()
            .filter(|change| change_ms(change.timestamp()) >= since)
            .map(|change| Touch {
                hash: change.hash(),
                deps: change.deps().to_vec(),
                at: change_ms(change.timestamp()),
                message: change.message().map(str::to_owned),
            })
            .collect();
        let mut by_block: BTreeMap<String, Vec<&Touch>> = BTreeMap::new();
        for touch in &recent {
            let patches = doc.diff(&touch.deps, &[touch.hash]);
            // Adding a block is not changing it: nobody had text in it to disagree about.
            let created = created_blocks(&patches);
            for (kind, id) in touched_targets(&patches) {
                if kind == TargetKind::Block && !created.contains(&id) {
                    by_block.entry(id).or_default().push(touch);
                }
            }
        }
        let dismissed = self.dismissed_conflicts(doc_id)?;
        let mut out = Vec::new();
        for (block_id, touches) in by_block {
            // The latest agent change that a person's change came close to.
            let pair = touches
                .iter()
                .filter(|a| a.by_agent())
                .flat_map(|a| {
                    touches
                        .iter()
                        .filter(|p| !p.by_agent() && (p.at - a.at).abs() <= CONFLICT_WINDOW_MS)
                        .map(move |p| (*a, *p))
                })
                .max_by_key(|(a, p)| a.at.max(p.at));
            let Some((agent, person)) = pair else {
                continue;
            };
            if dismissed.contains(&(block_id.clone(), agent.hash.to_string())) {
                continue;
            }
            let writer = match agent.session() {
                Some((session_id, _)) => self
                    .session(&session_id)
                    .map(|session| session.title)
                    .unwrap_or_else(|_| "Agent".to_owned()),
                None => "Agent".to_owned(),
            };
            let heads = doc.get_heads();
            let current = block_text_at(&mut doc, &heads, &block_id);
            out.push(BlockConflict {
                id: format!("{block_id}@{}", agent.hash),
                doc_id: doc_id.to_owned(),
                before: block_text_at(&mut doc, &agent.deps, &block_id),
                agent: block_text_at(&mut doc, &[agent.hash], &block_id),
                person: block_text_at(&mut doc, &[person.hash], &block_id),
                current,
                block_id,
                session_id: agent.session().map(|(id, _)| id),
                writer,
                detected_at: agent.at.max(person.at),
            });
        }
        out.sort_by(|a, b| b.detected_at.cmp(&a.detected_at).then(a.id.cmp(&b.id)));
        Ok(out)
    }

    fn dismissed_conflicts(&self, doc_id: &str) -> Result<BTreeSet<(String, String)>> {
        let mut statement = self
            .conn
            .prepare("SELECT block_id, agent_hash FROM dismissed_conflicts WHERE doc_id = ?1")?;
        let rows = statement.query_map([doc_id], |row| Ok((row.get(0)?, row.get(1)?)))?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    /// Hides a conflict. It does not come back for the same agent change.
    pub fn dismiss_conflict(&self, doc_id: &str, conflict_id: &str) -> Result<()> {
        let (block_id, agent_hash) = conflict_id
            .split_once('@')
            .ok_or_else(|| Error::InvalidBoardEdit("not a conflict id".to_owned()))?;
        self.conn.execute(
            "INSERT OR IGNORE INTO dismissed_conflicts (doc_id, block_id, agent_hash) VALUES (?1, ?2, ?3)",
            params![doc_id, block_id, agent_hash],
        )?;
        Ok(())
    }

    /// Keeps both versions as whole blocks: the block goes back to the person's version and the
    /// agent's version is added right below it, signed with the agent's name. Then the conflict
    /// is dismissed. Nothing either wrote is lost.
    pub fn keep_both(&mut self, doc_id: &str, conflict_id: &str) -> Result<()> {
        let conflict = self
            .doc_conflicts(doc_id)?
            .into_iter()
            .find(|conflict| conflict.id == conflict_id)
            .ok_or_else(|| {
                Error::InvalidBoardEdit("that conflict is already resolved".to_owned())
            })?;
        self.edit_doc(doc_id, None, |content| {
            let block = content
                .blocks()
                .into_iter()
                .find(|block| block.id == conflict.block_id)
                .ok_or_else(|| Error::InvalidBoardEdit("the block is gone".to_owned()))?;
            if block.block_type != BlockType::Table && block.text != conflict.person {
                let len = block.text.chars().count();
                content.replace_text(&block.id, 0, len, &conflict.person)?;
            }
            let copy = content.insert_block(Some(&block.id), block.block_type, &conflict.agent)?;
            content.set_attr(
                &copy,
                "author",
                crate::blocks::Attr::Str(conflict.writer.clone()),
            )?;
            Ok(())
        })?;
        self.dismiss_conflict(doc_id, conflict_id)
    }
}
