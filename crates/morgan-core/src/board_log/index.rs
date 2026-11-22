//! The derived rows of op-log boards: `placements` from their `node` records and `taggings` from
//! their `board` record's `tag_ids`. Boards still on Automerge keep their path in `indexer`.

use std::collections::BTreeSet;

use rusqlite::{Transaction, params};

use super::{placements, snapshot, tags};
use crate::Result;
use crate::tags::TagIndex;

/// Recomputes the rows of every op-log board with an op in `from < seq <= to`. When the tags doc
/// changed (`tags_changed`), the caller cleared every tagging, so every op-log board rewrites its
/// taggings too: a merge or an archive moves taggings of boards nobody touched.
pub(crate) fn index_op_boards(
    tx: &Transaction<'_>,
    index: &TagIndex,
    (from, to): (i64, i64),
    tags_changed: bool,
) -> Result<()> {
    let touched = boards_with_ops(tx, Some((from, to)))?;
    let boards = if tags_changed {
        boards_with_ops(tx, None)?
    } else {
        touched.clone()
    };
    for board_id in &boards {
        let loaded = snapshot::load(tx, board_id, None, true)?;
        if touched.contains(board_id) {
            placements::write_placements(tx, board_id, &loaded.state)?;
        }
        let tag_ids = loaded
            .state
            .get(board_id)
            .map(tags::tag_ids)
            .unwrap_or_default();
        write_taggings(tx, index, board_id, &tag_ids)?;
    }
    Ok(())
}

/// Op-log boards, all of them or those with an op in the range.
fn boards_with_ops(tx: &Transaction<'_>, range: Option<(i64, i64)>) -> Result<BTreeSet<String>> {
    let (from, to) = range.unwrap_or((0, i64::MAX));
    let mut statement = tx.prepare(
        "SELECT DISTINCT board_id FROM board_ops WHERE seq > ?1 AND seq <= ?2 ORDER BY board_id",
    )?;
    let boards = statement
        .query_map(params![from, to], |row| row.get(0))?
        .collect::<std::result::Result<_, _>>()?;
    Ok(boards)
}

/// A board's taggings: its `tag_ids` resolved through merges, archived tags left out, as for
/// every other item.
fn write_taggings(
    tx: &Transaction<'_>,
    index: &TagIndex,
    board_id: &str,
    tag_ids: &[String],
) -> Result<()> {
    tx.execute("DELETE FROM taggings WHERE target_id = ?1", [board_id])?;
    for tag_id in tag_ids {
        if let Some(resolved) = index.resolve(tag_id) {
            tx.execute(
                "INSERT OR IGNORE INTO taggings (target_id, target_kind, tag_id)
                 VALUES (?1, 'board', ?2)",
                params![board_id, resolved],
            )?;
        }
    }
    Ok(())
}
