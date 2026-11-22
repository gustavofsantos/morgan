//! The change sequence shared by `doc_changes` and `board_ops`.
//!
//! One `seq` space covers both tables, so one cursor follows the app's poll, the indexer's
//! `indexed_seq` and agents. A board op takes its `seq` from the AUTOINCREMENT counter of
//! `doc_changes` (`sqlite_sequence`), inside the same IMMEDIATE transaction as the write. The
//! counter is used rather than `MAX(seq) + 1` because compaction deletes `doc_changes` rows: a
//! plain max would hand a deleted row's number to a new op, and a poller that already passed it
//! would miss the op. The counter never goes down, so a number is never reused.

use rusqlite::{Connection, Transaction, params};

use crate::Result;

/// The newest `seq` in either table, 0 for an empty store.
pub(crate) fn latest_seq(conn: &Connection) -> Result<i64> {
    Ok(conn.query_row(
        "SELECT MAX(
           COALESCE((SELECT MAX(seq) FROM doc_changes), 0),
           COALESCE((SELECT MAX(seq) FROM board_ops), 0)
         )",
        [],
        |row| row.get(0),
    )?)
}

/// Takes the next `seq` for a board op. Call only inside an IMMEDIATE write transaction.
pub(crate) fn allocate(tx: &Transaction<'_>) -> Result<i64> {
    let high_water: i64 = tx.query_row(
        "SELECT COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'doc_changes'), 0)",
        [],
        |row| row.get(0),
    )?;
    let next = high_water + 1;
    let updated = tx.execute(
        "UPDATE sqlite_sequence SET seq = ?1 WHERE name = 'doc_changes'",
        params![next],
    )?;
    if updated == 0 {
        tx.execute(
            "INSERT INTO sqlite_sequence (name, seq) VALUES ('doc_changes', ?1)",
            params![next],
        )?;
    }
    Ok(next)
}
