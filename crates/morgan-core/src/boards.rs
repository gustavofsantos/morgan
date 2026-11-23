//! Board management: create, list, rename, pin, archive, and the last-opened board.
//!
//! Title, pin and archive live in the board doc (`meta`), so each change is a CRDT change
//! written through `Store::edit_board`, the same path as any other edit. The last-opened
//! board is the one row in `meta` (`default_board`), not a CRDT field.

use std::collections::HashMap;

use rusqlite::{Connection, TransactionBehavior, params};

use crate::board::{Board, Content, Node, NodeKind, OpenedBoard, TrackedDoc};
use crate::board_log::write::has_ops;
use crate::components::CopyMode;
use crate::tags::{read_item_tag_ids, write_item_tag_ids};
use crate::{Appended, DEFAULT_BOARD_KEY, Error, Result, Store, append_changes, replay_doc};

/// A board as Home and the board switcher list it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BoardSummary {
    pub id: String,
    pub title: String,
    pub pinned: bool,
    /// ms since the Unix epoch; `None` while the board is active.
    pub archived_at: Option<i64>,
    pub node_count: usize,
    /// Timestamp of the board's last change, in ms since the Unix epoch (0 if none).
    pub updated_at: i64,
}

/// A node `Store::place_content` added.
#[derive(Debug, Clone, PartialEq)]
pub struct PlacedNode {
    pub board_id: String,
    pub node_id: String,
    pub content_id: String,
    pub kind: NodeKind,
    pub x: f64,
    pub y: f64,
}

impl Store {
    /// Creates an empty board with the given title. It is not opened: call `set_last_opened`
    /// to make it the board the app opens next.
    pub fn create_board(&mut self, title: &str) -> Result<OpenedBoard> {
        let mut opened = OpenedBoard {
            board: Board::create(title)?,
            contents: Default::default(),
        };
        self.save(&mut opened)?;
        Ok(opened)
    }

    /// Every board in the store, archived ones included, oldest first.
    ///
    /// Scans `docs` for boards and replays each one. Keep this the only place that lists boards,
    /// so a derived index can replace it later without touching callers.
    pub fn list_boards(&self) -> Result<Vec<BoardSummary>> {
        let mut statement = self
            .conn
            .prepare("SELECT id FROM docs WHERE kind = 'board' ORDER BY id")?;
        let ids = statement
            .query_map([], |row| row.get::<_, String>(0))?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        ids.iter().map(|id| self.board_summary(id)).collect()
    }

    /// One board's summary. A doc that is not a board is reported as missing.
    pub fn board_summary(&self, board_id: &str) -> Result<BoardSummary> {
        require_board(&self.conn, board_id)?;
        if has_ops(&self.conn, board_id)? {
            return self.op_board_summary(board_id);
        }
        let mut doc = replay_doc(&self.conn, board_id)?;
        let updated_at = doc
            .get_changes_meta(&[])
            .iter()
            .map(|change| change.timestamp)
            .max()
            .unwrap_or(0);
        let board = Board {
            tracked: TrackedDoc::loaded(board_id.to_owned(), doc),
        };
        Ok(BoardSummary {
            id: board_id.to_owned(),
            title: board.title(),
            pinned: board.pinned(),
            archived_at: board.archived_at(),
            node_count: board.node_count(),
            updated_at,
        })
    }

    /// Renames a board. Titles are trimmed; an empty title is refused.
    pub fn rename_board(&mut self, board_id: &str, title: &str) -> Result<()> {
        if self.on_op_log(board_id)? {
            let title = crate::board::clean_title(title)?.to_owned();
            return self.op_set_board_field(board_id, "title", title.into());
        }
        self.edit_board(board_id, |board| board.set_title(title))
    }

    /// Pins or unpins a board.
    pub fn pin_board(&mut self, board_id: &str, pinned: bool) -> Result<()> {
        if self.on_op_log(board_id)? {
            return self.op_set_board_field(board_id, "pinned", pinned.into());
        }
        self.edit_board(board_id, |board| board.set_pinned(pinned))
    }

    /// Archives a board, or restores it. Archiving keeps every node and content doc.
    pub fn archive_board(&mut self, board_id: &str, archived: bool) -> Result<()> {
        if self.on_op_log(board_id)? {
            let archived_at = self.board_summary(board_id)?.archived_at;
            let value = match (archived, archived_at) {
                (true, None) => crate::board::now_ms().into(),
                (true, Some(at)) => at.into(),
                (false, _) => serde_json::Value::Null,
            };
            return self.op_set_board_field(board_id, "archived_at", value);
        }
        self.edit_board(board_id, |board| board.set_archived(archived))
    }

    /// Whether the board exists and its records live in the op log.
    fn on_op_log(&self, board_id: &str) -> Result<bool> {
        require_board(&self.conn, board_id)?;
        has_ops(&self.conn, board_id)
    }

    /// Applies `edit` to one board and stores what it changed in one transaction.
    /// An error from `edit` stores nothing.
    pub fn edit_board<T>(
        &mut self,
        board_id: &str,
        edit: impl FnOnce(&mut Board) -> Result<T>,
    ) -> Result<T> {
        let tx = self
            .conn
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        require_board(&tx, board_id)?;
        let mut board = Board {
            tracked: TrackedDoc::loaded(board_id.to_owned(), replay_doc(&tx, board_id)?),
        };
        let result = edit(&mut board)?;
        append_changes(&tx, board.tracked_mut(), "board", &mut Appended::default())?;
        tx.commit()?;
        board.tracked_mut().mark_saved();
        Ok(result)
    }

    /// Copies a board for Home's Duplicate, in one transaction, and returns the copy's summary.
    ///
    /// The copy shares documents with the original: its doc nodes point at the same content docs.
    /// Notes live on one board, so each note is copied (text and tags) under a new content id.
    /// Nodes keep the same positions, sizes, modes and stacking order. It gets new node and connection ids
    /// (connections are remapped to the new nodes) and the original's tags. Archived nodes and
    /// connections are not copied. The title is the original's with " copy" appended; the copy is
    /// neither pinned nor archived. The original is not changed.
    pub fn duplicate_board(&mut self, board_id: &str) -> Result<BoardSummary> {
        let _span = tracing::info_span!("core.duplicate_board", board_id).entered();
        if self.on_op_log(board_id)? {
            return self.op_duplicate_board(board_id);
        }
        let tx = self
            .conn
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        require_board(&tx, board_id)?;
        let source = Board {
            tracked: TrackedDoc::loaded(board_id.to_owned(), replay_doc(&tx, board_id)?),
        };
        let mut copy = Board::create(&format!("{} copy", source.title()))?;
        write_item_tag_ids(
            copy.tracked_mut().doc_mut(),
            &read_item_tag_ids(source.tracked.doc()),
        )?;
        let mut new_node_ids = HashMap::new();
        // A note lives on one board, so the copy gets its own copy of each note (text and tags).
        // Documents are shared: the copy's nodes point at the same content docs.
        let mut copied_notes: HashMap<String, String> = HashMap::new();
        let mut appended = Appended::default();
        for node in source.nodes() {
            let content_id = if node.kind.spec().copy == CopyMode::Duplicate {
                match copied_notes.get(&node.content_id) {
                    Some(id) => id.clone(),
                    None => {
                        let note = Content {
                            tracked: TrackedDoc::loaded(
                                node.content_id.clone(),
                                replay_doc(&tx, &node.content_id)?,
                            ),
                        };
                        let mut fresh = Content::create(node.kind, &note.text())?;
                        write_item_tag_ids(fresh.tracked_mut().doc_mut(), &note.tag_ids())?;
                        append_changes(
                            &tx,
                            fresh.tracked_mut(),
                            node.kind.as_str(),
                            &mut appended,
                        )?;
                        copied_notes.insert(node.content_id.clone(), fresh.id().to_owned());
                        fresh.id().to_owned()
                    }
                }
            } else {
                node.content_id.clone()
            };
            let new_id = copy.copy_node(&node, &content_id)?;
            new_node_ids.insert(node.id, new_id);
        }
        for connection in source.connections() {
            let from = remapped_node(&new_node_ids, &connection.from_node)?;
            let to = remapped_node(&new_node_ids, &connection.to_node)?;
            copy.add_connection(&from, &to, connection.label.as_deref())?;
        }
        let copy_id = copy.id().to_owned();
        append_changes(&tx, copy.tracked_mut(), "board", &mut appended)?;
        tx.commit()?;
        self.board_summary(&copy_id)
    }

    /// Places an existing document on a board: a new node that points at the same
    /// content doc, never a copy, so an edit through either node shows on every board. `at` is
    /// the node's position; `None` puts it right of the board's rightmost node, level with the
    /// topmost one (the origin on an empty board). Content can sit on a board more than once.
    pub fn place_content(
        &mut self,
        board_id: &str,
        content_id: &str,
        at: Option<(f64, f64)>,
    ) -> Result<PlacedNode> {
        let _span = tracing::info_span!("core.place_content", board_id, content_id).entered();
        let tx = self
            .conn
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        require_board(&tx, board_id)?;
        let content = Content {
            tracked: TrackedDoc::loaded(content_id.to_owned(), replay_doc(&tx, content_id)?),
        };
        // Content owned by one node (a note) is never placed twice; a session has no content doc.
        let kind = match content.kind() {
            Some(kind) if kind.spec().copy == CopyMode::Duplicate => {
                return Err(Error::InvalidBoardEdit(format!(
                    "{content_id} is a {0}; a {0} lives on one board, only shared content can be placed",
                    kind.spec().noun
                )));
            }
            Some(kind) => kind,
            None => {
                return Err(Error::InvalidBoardEdit(format!(
                    "{content_id} is not a document"
                )));
            }
        };
        check_at(at)?;
        if has_ops(&tx, board_id)? {
            drop(tx);
            return self.op_place(board_id, kind, content_id, at);
        }
        let mut board = Board {
            tracked: TrackedDoc::loaded(board_id.to_owned(), replay_doc(&tx, board_id)?),
        };
        let (x, y) = at.unwrap_or_else(|| free_spot(&board.nodes()));
        let node_id = board.insert_node(kind, content_id, x, y)?;
        append_changes(&tx, board.tracked_mut(), "board", &mut Appended::default())?;
        tx.commit()?;
        Ok(PlacedNode {
            board_id: board_id.to_owned(),
            node_id,
            content_id: content_id.to_owned(),
            kind,
            x,
            y,
        })
    }

    /// Puts an agent session on a board as a `session` node. The node holds the session id as
    /// its `content_id`; the session and its transcript stay in their own tables.
    pub fn place_session(
        &mut self,
        board_id: &str,
        session_id: &str,
        at: Option<(f64, f64)>,
    ) -> Result<PlacedNode> {
        let _span = tracing::info_span!("core.place_session", board_id, session_id).entered();
        let tx = self
            .conn
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        require_board(&tx, board_id)?;
        let session_exists: bool = tx.query_row(
            "SELECT EXISTS (SELECT 1 FROM sessions WHERE id = ?1)",
            [session_id],
            |row| row.get(0),
        )?;
        if !session_exists {
            return Err(Error::SessionMissing);
        }
        check_at(at)?;
        if has_ops(&tx, board_id)? {
            drop(tx);
            return self.op_place(board_id, NodeKind::Session, session_id, at);
        }
        let mut board = Board {
            tracked: TrackedDoc::loaded(board_id.to_owned(), replay_doc(&tx, board_id)?),
        };
        let (x, y) = at.unwrap_or_else(|| free_spot(&board.nodes()));
        let kind = NodeKind::Session;
        let node_id = board.insert_node(kind, session_id, x, y)?;
        append_changes(&tx, board.tracked_mut(), "board", &mut Appended::default())?;
        tx.commit()?;
        Ok(PlacedNode {
            board_id: board_id.to_owned(),
            node_id,
            content_id: session_id.to_owned(),
            kind,
            x,
            y,
        })
    }

    /// Makes `board_id` the board `open_default_board` returns next (the app's launch board).
    pub fn set_last_opened(&mut self, board_id: &str) -> Result<()> {
        require_board(&self.conn, board_id)?;
        self.conn.execute(
            "INSERT INTO meta (key, value) VALUES (?1, ?2)
             ON CONFLICT (key) DO UPDATE SET value = excluded.value",
            params![DEFAULT_BOARD_KEY, board_id],
        )?;
        Ok(())
    }
}

/// Gap between a placed node and the rightmost node already on the board.
const PLACE_GAP: f64 = 40.0;

/// Right of the rightmost node, level with the topmost; the origin on an empty board.
fn free_spot(nodes: &[Node]) -> (f64, f64) {
    let right = nodes.iter().map(|node| node.x + node.w).reduce(f64::max);
    let top = nodes.iter().map(|node| node.y).reduce(f64::min);
    match (right, top) {
        (Some(right), Some(top)) => (right + PLACE_GAP, top),
        _ => (0.0, 0.0),
    }
}

fn check_at(at: Option<(f64, f64)>) -> Result<()> {
    match at {
        Some((x, y)) if !(x.is_finite() && y.is_finite()) => Err(Error::InvalidBoardEdit(
            "node coordinates must be finite".to_owned(),
        )),
        _ => Ok(()),
    }
}

fn remapped_node(new_node_ids: &HashMap<String, String>, old_id: &str) -> Result<String> {
    new_node_ids.get(old_id).cloned().ok_or_else(|| {
        Error::MalformedDoc(format!(
            "connection endpoint {old_id} is not an active node"
        ))
    })
}

fn require_board(conn: &Connection, board_id: &str) -> Result<()> {
    let is_board: bool = conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM docs WHERE id = ?1 AND kind = 'board')",
        [board_id],
        |row| row.get(0),
    )?;
    if is_board {
        Ok(())
    } else {
        Err(Error::DocMissing(board_id.to_owned()))
    }
}
