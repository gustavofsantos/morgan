//! The one write path for board records. The UI command, `morgan mcp` and the in-app agent all
//! reach it through `Store::write_board_ops`.

use automerge::ActorId;
use rusqlite::{Transaction, params};
use serde_json::{Map, Value};

use super::resolve;
use super::{OpInput, SeqRange, sequence, snapshot};
use crate::attribution;
use crate::{Error, Result};

/// The actor of a write the app makes itself. Attributed writes (`morgan mcp`, agent turns) use
/// the scope's actor instead, as Automerge writes do.
pub(crate) const PERSON_ACTOR: &str = "person";

/// Who a batch is attributed to, from the thread's attribution scope.
pub(crate) struct Writer {
    actor: String,
    message: Option<String>,
}

impl Writer {
    pub(crate) fn current() -> Self {
        match attribution::current() {
            Some(scope) => Self {
                actor: ActorId::from(scope.actor.as_slice()).to_hex_string(),
                message: Some(scope.message),
            },
            None => Self {
                actor: PERSON_ACTOR.to_owned(),
                message: None,
            },
        }
    }
}

/// What every op of one batch shares.
struct Stamp<'a> {
    board_id: &'a str,
    batch_id: &'a str,
    writer: &'a Writer,
    ts: i64,
}

/// Writes one batch inside the caller's IMMEDIATE transaction. Each op takes the next `seq`,
/// computes its own `prev` from the state the earlier ops left, and the batch is all or nothing.
pub(crate) fn write_batch(
    tx: &Transaction<'_>,
    board_id: &str,
    batch_id: &str,
    ops: &[OpInput],
    writer: &Writer,
) -> Result<SeqRange> {
    check_batch(tx, board_id, batch_id, ops)?;
    let mut loaded = snapshot::load(tx, board_id, None, true)?;
    let stamp = Stamp {
        board_id,
        batch_id,
        writer,
        ts: now_ms(),
    };
    let mut seq_first = None;
    let mut seq_last = 0;
    for op in ops {
        let seq = write_op(tx, &stamp, op, &mut loaded)?;
        seq_first.get_or_insert(seq);
        seq_last = seq;
    }
    Ok(SeqRange {
        seq_first: seq_first.unwrap_or(seq_last),
        seq_last,
    })
}

fn check_batch(
    tx: &Transaction<'_>,
    board_id: &str,
    batch_id: &str,
    ops: &[OpInput],
) -> Result<()> {
    if ops.is_empty() {
        return Err(Error::InvalidBoardEdit(
            "a batch needs at least one op".to_owned(),
        ));
    }
    uuid::Uuid::parse_str(batch_id)
        .map_err(|_| Error::InvalidBoardEdit(format!("batch id {batch_id} is not a UUID")))?;
    // A board whose content is an Automerge doc has no op log; writing to it would split it.
    let is_doc: bool = tx.query_row(
        "SELECT EXISTS (SELECT 1 FROM docs WHERE id = ?1)",
        [board_id],
        |row| row.get(0),
    )?;
    if is_doc {
        return Err(Error::InvalidBoardEdit(format!(
            "board {board_id} is an Automerge board and has no op log"
        )));
    }
    Ok(())
}

fn write_op(
    tx: &Transaction<'_>,
    stamp: &Stamp<'_>,
    op: &OpInput,
    loaded: &mut snapshot::Loaded,
) -> Result<i64> {
    if let Some(reason) = resolve::refusal(
        &loaded.state,
        stamp.board_id,
        (&op.record_id, &op.record_type, &op.set),
    ) {
        return Err(Error::InvalidBoardEdit(reason));
    }
    let prev = resolve::prev_of(&loaded.state, &op.record_id, &op.set);
    let seq = sequence::allocate(tx)?;
    insert_op(tx, seq, stamp, op, &prev)?;
    resolve::apply(&mut loaded.state, &op.record_id, &op.record_type, &op.set);
    loaded.tail += 1;
    if loaded.tail == snapshot::SNAPSHOT_EVERY {
        snapshot::write(tx, stamp.board_id, seq, &loaded.state)?;
        loaded.tail = 0;
    }
    Ok(seq)
}

fn insert_op(
    tx: &Transaction<'_>,
    seq: i64,
    stamp: &Stamp<'_>,
    op: &OpInput,
    prev: &Map<String, Value>,
) -> Result<()> {
    tx.execute(
        "INSERT INTO board_ops
           (seq, board_id, record_id, record_type, \"set\", prev, batch_id, actor, message, ts)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
        params![
            seq,
            stamp.board_id,
            op.record_id,
            op.record_type,
            json_text(&op.set)?,
            json_text(prev)?,
            stamp.batch_id,
            stamp.writer.actor,
            stamp.writer.message,
            stamp.ts,
        ],
    )?;
    Ok(())
}

fn json_text(map: &Map<String, Value>) -> Result<String> {
    serde_json::to_string(map).map_err(|error| Error::MalformedDoc(error.to_string()))
}

fn now_ms() -> i64 {
    let elapsed = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH);
    elapsed.map_or(0, |elapsed| {
        i64::try_from(elapsed.as_millis()).unwrap_or(i64::MAX)
    })
}
