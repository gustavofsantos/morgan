//! Opening an op-log board for the app (#178). The UI reads the board's records from the scene
//! store; the core still keeps replicas of the board's content docs (documents and post-its) so
//! the UI's content changes merge and the poll can send deltas, as before.
//!
//! `OpenedBoard` carries those replicas. For an op-log board its `board` is an empty, never-saved
//! placeholder with the board's id: board edits go through `write_board_ops`, so nothing is ever
//! appended for it (`append_changes` writes only unsaved changes, and refuses a migrated board).

use std::collections::HashMap;

use automerge::AutoCommit;

use super::BoardRecords;
use crate::board::{Board, Content, OpenedBoard, TrackedDoc};
use crate::{Result, Store, replay_doc};

impl Store {
    /// Opens a board for the app: moves it onto the op log first if it is still an Automerge
    /// board, then returns its records and the content replicas the app keeps for merging.
    pub fn open_op_board(&mut self, board_id: &str) -> Result<(BoardRecords, OpenedBoard)> {
        if !self.board_on_op_log(board_id)? {
            self.migrate_board(board_id)?;
        }
        let records = self.open_board_records(board_id, None)?;
        let mut contents = HashMap::new();
        for id in records.contents.keys() {
            let tracked = TrackedDoc::loaded(id.clone(), replay_doc(&self.conn, id)?);
            contents.insert(id.clone(), Content { tracked });
        }
        let board = Board {
            tracked: TrackedDoc::loaded(board_id.to_owned(), AutoCommit::new()),
        };
        Ok((records, OpenedBoard { board, contents }))
    }
}
