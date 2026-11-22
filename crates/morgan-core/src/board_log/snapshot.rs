//! Loading a board's records: the newest snapshot at or before a seq, then the ops after it.
//!
//! A snapshot is written after every `SNAPSHOT_EVERY` ops of a board. It only caches a replay:
//! the ops stay, so replaying them from seq 0 gives the same state (see the tests).

use rusqlite::{Connection, OptionalExtension, Transaction, params};
use serde_json::{Map, Value};

use super::resolve::{self, State};
use crate::Result;

/// Ops per board between two snapshots.
pub(crate) const SNAPSHOT_EVERY: i64 = 500;

/// A board's state and how far the log it came from reaches.
pub(crate) struct Loaded {
    pub state: State,
    /// Ops read after the snapshot the load started from.
    pub tail: i64,
}

/// Resolves the board's records as of `at` (every op when `None`). With `use_snapshots`, the
/// load starts from the newest snapshot at or before `at`; without it, it replays from seq 0.
pub(crate) fn load(
    conn: &Connection,
    board_id: &str,
    at: Option<i64>,
    use_snapshots: bool,
) -> Result<Loaded> {
    let at = at.unwrap_or(i64::MAX);
    let (mut state, from) = if use_snapshots {
        newest_snapshot(conn, board_id, at)?
    } else {
        (State::new(), 0)
    };
    let mut statement = conn.prepare_cached(
        "SELECT record_id, record_type, \"set\" FROM board_ops
         WHERE board_id = ?1 AND seq > ?2 AND seq <= ?3 ORDER BY seq",
    )?;
    let mut rows = statement.query(params![board_id, from, at])?;
    let mut tail = 0;
    while let Some(row) = rows.next()? {
        let set: Map<String, Value> = serde_json::from_str(&row.get::<_, String>(2)?)
            .map_err(|error| crate::Error::MalformedDoc(error.to_string()))?;
        resolve::apply(
            &mut state,
            &row.get::<_, String>(0)?,
            &row.get::<_, String>(1)?,
            &set,
        );
        tail += 1;
    }
    Ok(Loaded { state, tail })
}

fn newest_snapshot(conn: &Connection, board_id: &str, at: i64) -> Result<(State, i64)> {
    let row: Option<(i64, String)> = conn
        .query_row(
            "SELECT seq, records FROM board_snapshots
             WHERE board_id = ?1 AND seq <= ?2 ORDER BY seq DESC LIMIT 1",
            params![board_id, at],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()?;
    match row {
        Some((seq, records)) => {
            let state = serde_json::from_str(&records)
                .map_err(|error| crate::Error::MalformedDoc(error.to_string()))?;
            Ok((state, seq))
        }
        None => Ok((State::new(), 0)),
    }
}

/// Stores the state after the op at `seq` as the board's snapshot.
pub(crate) fn write(tx: &Transaction<'_>, board_id: &str, seq: i64, state: &State) -> Result<()> {
    let records = serde_json::to_string(state)
        .map_err(|error| crate::Error::MalformedDoc(error.to_string()))?;
    tx.execute(
        "INSERT INTO board_snapshots (board_id, seq, records) VALUES (?1, ?2, ?3)",
        params![board_id, seq, records],
    )?;
    Ok(())
}
