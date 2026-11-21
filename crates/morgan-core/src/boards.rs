//! Board management: create, list, rename, pin, archive, and the last-opened board.
//!
//! Title, pin and archive live in the board doc (`meta`), so each change is a CRDT change
//! written through `Store::edit_board`, the same path as any other edit. The last-opened
//! board is the one row in `meta` (`default_board`), not a CRDT field.

use std::collections::HashMap;

use rusqlite::{Connection, TransactionBehavior, params};

use crate::board::{Board, OpenedBoard, TrackedDoc};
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
    /// The copy shares content with the original: its nodes point at the same content docs, with
    /// the same positions, sizes, modes and stacking order. It gets new node and connection ids
    /// (connections are remapped to the new nodes) and the original's tags. Archived nodes and
    /// connections are not copied. The title is the original's with " copy" appended; the copy is
    /// neither pinned nor archived. The original is not changed.
    pub fn duplicate_board(&mut self, board_id: &str) -> Result<BoardSummary> {
        let _span = tracing::info_span!("core.duplicate_board", board_id).entered();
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
        for node in source.nodes() {
            let new_id = copy.copy_node(&node)?;
            new_node_ids.insert(node.id, new_id);
        }
        for connection in source.connections() {
            let from = remapped_node(&new_node_ids, &connection.from_node)?;
            let to = remapped_node(&new_node_ids, &connection.to_node)?;
            copy.add_connection(&from, &to, connection.label.as_deref())?;
        }
        let copy_id = copy.id().to_owned();
        append_changes(&tx, copy.tracked_mut(), "board", &mut Appended::default())?;
        tx.commit()?;
        self.board_summary(&copy_id)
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
