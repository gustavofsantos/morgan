//! The one write path for board records. The UI command, `morgan mcp` and the in-app agent all
//! reach it through `Store::write_board_ops`.

use automerge::ActorId;
use rusqlite::{Transaction, params};
use serde_json::{Map, Value};

use super::resolve;
use super::{OpInput, SeqRange, sequence, snapshot};
use crate::attribution;
use crate::changes::{ActivityWriter, record_targets};
use crate::{Error, Result};

/// The actor of a write the app makes itself. Attributed writes (`morgan mcp`, agent turns) use
/// the scope's actor instead, as Automerge writes do.
pub(crate) const PERSON_ACTOR: &str = "person";

/// The actor and message of the batch that moves an Automerge board onto the op log (#148).
pub(crate) const IMPORT_ACTOR: &str = "import";
pub(crate) const IMPORT_MESSAGE: &str = "import";

/// Who a batch is attributed to, from the thread's attribution scope.
pub(crate) struct Writer {
    actor: String,
    message: Option<String>,
    /// For an agent turn: the session id and the name the app shows, for `agent_activity`.
    turn: Option<(String, String)>,
}

impl Writer {
    pub(crate) fn current() -> Self {
        match attribution::current() {
            Some(scope) => Self {
                actor: ActorId::from(scope.actor.as_slice()).to_hex_string(),
                message: Some(scope.message),
                turn: scope.turn.map(|turn| (turn.session_id, scope.writer)),
            },
            None => Self::person(None),
        }
    }

    /// The current scope's writer, or the person with `message` when there is none (a write the
    /// app makes for the person, such as a restore).
    pub(crate) fn current_or_person(message: String) -> Self {
        match attribution::current() {
            Some(_) => Self::current(),
            None => Self::person(Some(message)),
        }
    }

    /// The person in the app. `message` is set only on writes the app makes for them, such as
    /// `revert session:<id> turn:<n>`.
    pub(crate) fn person(message: Option<String>) -> Self {
        Self {
            actor: PERSON_ACTOR.to_owned(),
            message,
            turn: None,
        }
    }

    /// The migration's `import` batch.
    pub(crate) fn import() -> Self {
        Self {
            actor: IMPORT_ACTOR.to_owned(),
            message: Some(IMPORT_MESSAGE.to_owned()),
            turn: None,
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
/// A board that is still an Automerge doc is refused.
pub(crate) fn write_batch(
    tx: &Transaction<'_>,
    board_id: &str,
    batch_id: &str,
    ops: &[OpInput],
    writer: &Writer,
) -> Result<SeqRange> {
    refuse_unmigrated(tx, board_id)?;
    append_batch(tx, board_id, batch_id, ops, writer)
}

/// Writes one batch without asking whether the board is still an Automerge board. Only the
/// migration calls it directly: its `import` batch is what moves a board onto the op log.
pub(crate) fn append_batch(
    tx: &Transaction<'_>,
    board_id: &str,
    batch_id: &str,
    ops: &[OpInput],
    writer: &Writer,
) -> Result<SeqRange> {
    check_batch(batch_id, ops)?;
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
    // An agent turn's records show as being edited for a few seconds, as blocks and nodes do.
    if let Some((session_id, writer)) = &writer.turn {
        let who = ActivityWriter { session_id, writer };
        record_targets(
            tx,
            &who,
            board_id,
            ops.iter().map(|op| op.record_id.as_str()),
        )?;
    }
    Ok(SeqRange {
        seq_first: seq_first.unwrap_or(seq_last),
        seq_last,
    })
}

fn check_batch(batch_id: &str, ops: &[OpInput]) -> Result<()> {
    if ops.is_empty() {
        return Err(Error::InvalidBoardEdit(
            "a batch needs at least one op".to_owned(),
        ));
    }
    uuid::Uuid::parse_str(batch_id)
        .map_err(|_| Error::InvalidBoardEdit(format!("batch id {batch_id} is not a UUID")))?;
    Ok(())
}

/// Whether the board has an op log: a migrated board keeps its `docs` row and has ops.
pub(crate) fn has_ops(tx: &rusqlite::Connection, board_id: &str) -> Result<bool> {
    Ok(tx.query_row(
        "SELECT EXISTS (SELECT 1 FROM board_ops WHERE board_id = ?1)",
        [board_id],
        |row| row.get(0),
    )?)
}

/// A board that is still an Automerge doc (a `docs` row and no ops yet) has no op log; writing
/// to it would split it.
fn refuse_unmigrated(tx: &Transaction<'_>, board_id: &str) -> Result<()> {
    let is_doc: bool = tx.query_row(
        "SELECT EXISTS (SELECT 1 FROM docs WHERE id = ?1)",
        [board_id],
        |row| row.get(0),
    )?;
    if is_doc && !has_ops(tx, board_id)? {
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
    follow_terminal(tx, loaded.state.get(&op.record_id), op)?;
    loaded.tail += 1;
    if loaded.tail == snapshot::SNAPSHOT_EVERY {
        snapshot::write(tx, stamp.board_id, seq, &loaded.state)?;
        loaded.tail = 0;
    }
    Ok(seq)
}

/// A terminal's machine-local row follows its node (#182): archived when the node is removed,
/// back when it is restored. Here, so every writer (the board, undo, history restore) keeps it.
fn follow_terminal(
    tx: &Transaction<'_>,
    record: Option<&resolve::Record>,
    op: &OpInput,
) -> Result<()> {
    let Some(archived) = op.set.get("archived_at") else {
        return Ok(());
    };
    let Some(record) = record else {
        return Ok(());
    };
    let field = |name: &str| record.get(name).and_then(Value::as_str);
    if field("type") != Some("node") || field("kind") != Some("terminal") {
        return Ok(());
    }
    match field("content_id") {
        Some(terminal_id) => crate::terminals::set_archived(tx, terminal_id, archived.as_i64()),
        None => Ok(()),
    }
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
