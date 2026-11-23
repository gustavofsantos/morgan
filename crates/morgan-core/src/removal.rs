//! Removed nodes on a board, and restoring them. Removing a document takes only its node off the
//! board; the document stays in the library. A note lives on one board, so deleting it archives
//! its node and its content together, and restoring brings both back.

use automerge::{ROOT, ReadDoc, transaction::Transactable};
use rusqlite::TransactionBehavior;
use serde::Serialize;

use crate::board::{Board, Content, TrackedDoc, is_archived, map_at};
use crate::board_log::write::has_ops;
use crate::components::{ContentSource, has_content_doc, owns_content};
use crate::{Appended, Error, Result, Store, append_changes, replay_doc};

/// A node removed from a board, as the board's "Removed" list shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct RemovedItem {
    pub node_id: String,
    pub content_id: String,
    /// `doc`, `postit`, `session` or `terminal`.
    pub kind: String,
    pub title: String,
    /// When the node was removed, in ms since the Unix epoch.
    pub removed_at: i64,
}

impl Store {
    /// The nodes removed from `board_id`, most recent first. A document that is back on the board
    /// through another node is left out.
    pub fn removed_items(&self, board_id: &str) -> Result<Vec<RemovedItem>> {
        if has_ops(&self.conn, board_id)? {
            return self.op_removed_items(board_id);
        }
        let board = Board {
            tracked: TrackedDoc::loaded(board_id.to_owned(), replay_doc(&self.conn, board_id)?),
        };
        let active: std::collections::HashSet<String> = board
            .nodes()
            .into_iter()
            .map(|node| node.content_id)
            .collect();
        let mut items = Vec::new();
        for (node, removed_at) in board.archived_nodes() {
            if active.contains(&node.content_id) {
                continue;
            }
            if node.kind.spec().content == ContentSource::None {
                if let Some(title) = self.pointer_title(node.kind.as_str(), &node.content_id) {
                    items.push(RemovedItem {
                        node_id: node.id,
                        content_id: node.content_id,
                        kind: node.kind.as_str().to_owned(),
                        title,
                        removed_at,
                    });
                }
                continue;
            }
            let Ok(doc) = replay_doc(&self.conn, &node.content_id) else {
                continue;
            };
            let content = Content {
                tracked: TrackedDoc::loaded(node.content_id.clone(), doc),
            };
            let Some(kind) = content.kind() else {
                continue;
            };
            items.push(RemovedItem {
                node_id: node.id,
                content_id: node.content_id,
                kind: kind.as_str().to_owned(),
                title: content.title(),
                removed_at,
            });
        }
        items.sort_by(|a, b| {
            b.removed_at
                .cmp(&a.removed_at)
                .then_with(|| a.node_id.cmp(&b.node_id))
        });
        Ok(items)
    }

    /// Puts a removed node back on its board, in one transaction. For a note, the note's content
    /// comes back too; a document's own archive state is left alone.
    pub fn restore_node(&mut self, board_id: &str, node_id: &str) -> Result<()> {
        let tx = self
            .conn
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        if has_ops(&tx, board_id)? {
            // A terminal's row follows its node in the op write itself (`board_log::write`).
            let (kind, content_id) = Store::op_unarchive_node(&tx, board_id, node_id)?;
            if owns_content(&kind) && has_content_doc(&kind) {
                unarchive_note(&tx, &content_id)?;
            }
            tx.commit()?;
            return Ok(());
        }
        let mut board = Board {
            tracked: TrackedDoc::loaded(board_id.to_owned(), replay_doc(&tx, board_id)?),
        };
        let (node, _) = board
            .archived_nodes()
            .into_iter()
            .find(|(node, _)| node.id == node_id)
            .ok_or_else(|| Error::InvalidBoardEdit(format!("node {node_id} is not removed")))?;
        {
            let doc = board.tracked_mut().doc_mut();
            let nodes = map_at(doc, &ROOT, "nodes")?;
            let entry = map_at(doc, &nodes, node_id)?;
            doc.delete(&entry, "archived_at")?;
        }
        let mut appended = Appended::default();
        if node.kind.spec().content == ContentSource::None {
            append_changes(&tx, board.tracked_mut(), "board", &mut appended)?;
            tx.commit()?;
            return Ok(());
        }
        let mut content = Content {
            tracked: TrackedDoc::loaded(
                node.content_id.clone(),
                replay_doc(&tx, &node.content_id)?,
            ),
        };
        let owned = content
            .kind()
            .is_some_and(|kind| owns_content(kind.as_str()));
        if owned && is_archived(content.tracked.doc(), &ROOT) {
            let doc = content.tracked_mut().doc_mut();
            if doc.get(ROOT, "archived_at")?.is_some() {
                doc.delete(ROOT, "archived_at")?;
            }
            let kind = content.kind().map_or("postit", |kind| kind.as_str());
            append_changes(&tx, content.tracked_mut(), kind, &mut appended)?;
        }
        append_changes(&tx, board.tracked_mut(), "board", &mut appended)?;
        tx.commit()?;
        Ok(())
    }
}

/// Brings a removed note's content back with its node.
fn unarchive_note(tx: &rusqlite::Transaction<'_>, content_id: &str) -> Result<()> {
    let mut content = Content {
        tracked: TrackedDoc::loaded(content_id.to_owned(), replay_doc(tx, content_id)?),
    };
    if is_archived(content.tracked.doc(), &ROOT) {
        content
            .tracked_mut()
            .doc_mut()
            .delete(ROOT, "archived_at")?;
        let kind = content.kind().map_or("postit", |kind| kind.as_str());
        append_changes(tx, content.tracked_mut(), kind, &mut Appended::default())?;
    }
    Ok(())
}

impl Store {
    /// The title of what a node without a content doc points at: a session's or a terminal's.
    fn pointer_title(&self, kind: &str, id: &str) -> Option<String> {
        match kind {
            "terminal" => self.terminal(id).ok().map(|terminal| terminal.title),
            _ => self.session(id).ok().map(|session| session.title),
        }
    }

    /// `removed_items` for a board on the op log.
    fn op_removed_items(&self, board_id: &str) -> Result<Vec<RemovedItem>> {
        let mut items = Vec::new();
        for (node_id, kind, content_id, removed_at) in self.op_removed_nodes(board_id)? {
            let title = if !has_content_doc(&kind) {
                match self.pointer_title(&kind, &content_id) {
                    Some(title) => title,
                    None => continue,
                }
            } else {
                match self.content_text(&content_id) {
                    Ok(text) => text.lines().next().unwrap_or_default().to_owned(),
                    Err(_) => continue,
                }
            };
            items.push(RemovedItem {
                node_id,
                content_id,
                kind,
                title,
                removed_at,
            });
        }
        items.sort_by(|a, b| {
            b.removed_at
                .cmp(&a.removed_at)
                .then_with(|| a.node_id.cmp(&b.node_id))
        });
        Ok(items)
    }
}
