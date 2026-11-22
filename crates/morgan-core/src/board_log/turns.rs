//! An agent turn's board ops (#149). A turn's batches are found by their message
//! (`session:<id> turn:<n>`), so op-log boards need no `turn_heads` row. Each op carries its own
//! `prev`, so what the turn changed is read from its ops alone, even when other writers' ops sit
//! between them.

use std::collections::BTreeMap;

use rusqlite::{Connection, params};
use serde_json::{Map, Value};

use super::BoardOp;
use crate::Result;
use crate::attribution::ChangeOrigin;

/// One record a turn wrote: per field, the value before the turn's first op on it, the value
/// its last op set, and that last op's seq.
pub(crate) struct TurnRecord {
    pub record_id: String,
    pub record_type: String,
    pub fields: BTreeMap<String, FieldChange>,
}

pub(crate) struct FieldChange {
    pub before: Value,
    pub after: Value,
    pub last_seq: i64,
}

impl TurnRecord {
    /// The turn made the record: its first op set `type` where there was none.
    pub(crate) fn created(&self) -> bool {
        self.fields
            .get("type")
            .is_some_and(|field| field.before.is_null())
    }

    pub(crate) fn before(&self, field: &str) -> Option<&Value> {
        self.fields.get(field).map(|change| &change.before)
    }
}

/// Every op whose message is `message`, grouped by board, in seq order.
pub(crate) fn ops_with_message(
    conn: &Connection,
    message: &str,
) -> Result<BTreeMap<String, Vec<BoardOp>>> {
    let mut statement = conn.prepare_cached(
        "SELECT board_id, seq, record_id, record_type, \"set\", prev, batch_id, actor, message, ts
         FROM board_ops WHERE message = ?1 ORDER BY seq",
    )?;
    let mut rows = statement.query([message])?;
    let mut boards: BTreeMap<String, Vec<BoardOp>> = BTreeMap::new();
    while let Some(row) = rows.next()? {
        let op = BoardOp {
            seq: row.get(1)?,
            record_id: row.get(2)?,
            record_type: row.get(3)?,
            set: parse(&row.get::<_, String>(4)?)?,
            prev: parse(&row.get::<_, String>(5)?)?,
            batch_id: row.get(6)?,
            actor: row.get(7)?,
            message: row.get(8)?,
            ts: row.get(9)?,
        };
        boards.entry(row.get(0)?).or_default().push(op);
    }
    Ok(boards)
}

fn parse(text: &str) -> Result<Map<String, Value>> {
    serde_json::from_str(text).map_err(|error| crate::Error::MalformedDoc(error.to_string()))
}

/// The records a turn's ops wrote, in the order it first wrote them.
pub(crate) fn turn_records(ops: &[BoardOp]) -> Vec<TurnRecord> {
    let mut records: Vec<TurnRecord> = Vec::new();
    for op in ops {
        let index = match records.iter().position(|r| r.record_id == op.record_id) {
            Some(index) => index,
            None => {
                records.push(TurnRecord {
                    record_id: op.record_id.clone(),
                    record_type: op.record_type.clone(),
                    fields: BTreeMap::new(),
                });
                records.len() - 1
            }
        };
        for (field, after) in &op.set {
            let before = op.prev.get(field).cloned().unwrap_or(Value::Null);
            records[index]
                .fields
                .entry(field.clone())
                .and_modify(|change| {
                    change.after = after.clone();
                    change.last_seq = op.seq;
                })
                .or_insert(FieldChange {
                    before,
                    after: after.clone(),
                    last_seq: op.seq,
                });
        }
    }
    records
}

/// For each turn of a session that wrote board ops, how many op-log boards it touched.
pub(crate) fn session_board_turns(
    conn: &Connection,
    session_id: &str,
) -> Result<BTreeMap<i64, usize>> {
    // `session:<id> turn:` — the message of turn 0 without its number.
    let turn_zero = crate::attribution::turn_message(session_id, 0);
    let prefix = &turn_zero[..turn_zero.len() - 1];
    let mut statement = conn.prepare(
        "SELECT message, COUNT(DISTINCT board_id) FROM board_ops
         WHERE substr(message, 1, length(?1)) = ?1 GROUP BY message",
    )?;
    let rows = statement.query_map(params![prefix], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?))
    })?;
    let mut turns = BTreeMap::new();
    for row in rows {
        let (message, boards) = row?;
        if let Some(turn) = ChangeOrigin::of(Some(&message)).session()
            && turn.session_id == session_id
        {
            *turns.entry(turn.turn).or_default() += usize::try_from(boards).unwrap_or(0);
        }
    }
    Ok(turns)
}
