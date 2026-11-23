//! Tail the persisted Automerge log for the desktop's open board.

use std::collections::HashMap;

use rusqlite::params;

use crate::{
    Result, Store,
    board::{Board, Content, OpenedBoard, TrackedDoc},
    board_log::{BoardOp, read, sequence},
    replay_doc,
};

pub struct BoardChanges {
    /// Highest global sequence visible to the same read transaction as these bytes.
    pub cursor: i64,
    /// Incremental bytes grouped by doc, with referenced content before the board.
    pub docs: Vec<(String, Vec<u8>)>,
    /// The board's record ops after the cursor, in seq order (`board_log`).
    pub ops: Vec<BoardOp>,
}

impl Store {
    /// The newest `seq` of `doc_changes` or `board_ops`: one cursor for both.
    pub fn latest_change_seq(&self) -> Result<i64> {
        sequence::latest_seq(&self.conn)
    }

    /// Applies changes from SQLite to the open replica without writing them back.
    /// Each returned content delta has a known base on the caller's replica.
    /// A newly referenced document instead includes its complete history.
    pub fn poll_board_changes(
        &mut self,
        opened: &mut OpenedBoard,
        cursor: i64,
    ) -> Result<BoardChanges> {
        // Compaction and writers may alter the log while we poll. Read the
        // high-water mark, deltas and new content from one SQLite snapshot.
        let tx = self.conn.transaction()?;
        let latest = sequence::latest_seq(&tx)?;
        if latest <= cursor {
            return Ok(BoardChanges {
                cursor,
                docs: Vec::new(),
                ops: Vec::new(),
            });
        }
        // Only a poll that finds new rows is traced; idle 250 ms ticks stay silent.
        let _span =
            tracing::info_span!("core.poll_apply", from_seq = cursor, to_seq = latest).entered();

        let board_id = opened.board.id().to_owned();
        let ops = read::ops_between(&tx, &board_id, cursor, latest)?;
        let mut deltas = HashMap::<String, Vec<u8>>::new();
        {
            let mut statement = tx.prepare_cached(
                "SELECT doc_id, bytes FROM doc_changes WHERE seq > ?1 AND seq <= ?2 ORDER BY seq",
            )?;
            let mut rows = statement.query(params![cursor, latest])?;
            while let Some(row) = rows.next()? {
                let id = row.get::<_, String>(0)?;
                let bytes = row.get::<_, Vec<u8>>(1)?;
                deltas.entry(id).or_default().extend_from_slice(&bytes);
            }
        }

        let board_delta = deltas.remove(&board_id);
        let board = if let Some(bytes) = &board_delta {
            let mut tracked = TrackedDoc::clone_of(&opened.board.tracked);
            tracked.apply_incremental(bytes)?;
            tracked.mark_saved();
            Some(Board { tracked })
        } else {
            None
        };

        let mut docs = Vec::new();
        let mut contents = HashMap::new();
        // On an op-log board, content placed by another writer arrives as a node op.
        for id in placed_contents(&ops) {
            if opened.contents.contains_key(id) || contents.contains_key(id) {
                continue;
            }
            let mut tracked = TrackedDoc::loaded(id.to_owned(), replay_doc(&tx, id)?);
            docs.push((id.to_owned(), tracked.save_full()));
            contents.insert(id.to_owned(), Content { tracked });
        }
        if let Some(board) = &board {
            for node in board.nodes() {
                if node.kind.spec().content == crate::components::ContentSource::None {
                    continue;
                }
                let id = node.content_id;
                if opened.contents.contains_key(&id) || contents.contains_key(&id) {
                    continue;
                }
                let mut tracked = TrackedDoc::loaded(id.clone(), replay_doc(&tx, &id)?);
                docs.push((id.clone(), tracked.save_full()));
                contents.insert(id, Content { tracked });
            }
        }

        for (id, bytes) in deltas {
            if let Some(content) = opened.contents.get(&id) {
                let mut tracked = TrackedDoc::clone_of(&content.tracked);
                tracked.apply_incremental(&bytes)?;
                tracked.mark_saved();
                docs.push((id.clone(), bytes));
                contents.insert(id, Content { tracked });
            }
        }
        if let Some(bytes) = board_delta {
            docs.push((board_id, bytes));
        }

        tx.commit()?;
        if let Some(board) = board {
            opened.board = board;
        }
        opened.contents.extend(contents);
        Ok(BoardChanges {
            cursor: latest,
            docs,
            ops,
        })
    }
}

/// The content docs that node ops in `ops` place (documents and post-its; a session has none).
fn placed_contents(ops: &[crate::board_log::BoardOp]) -> impl Iterator<Item = &str> {
    ops.iter()
        .filter(|op| op.record_type == "node")
        .filter(|op| {
            let kind = op.set.get("kind").and_then(serde_json::Value::as_str);
            kind.is_none_or(crate::components::has_content_doc)
        })
        .filter_map(|op| op.set.get("content_id").and_then(serde_json::Value::as_str))
}
