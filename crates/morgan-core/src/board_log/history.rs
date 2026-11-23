//! Board history (#154): the batches of a board's op log, newest first, each with who wrote it and
//! a one-line summary ("moved 12 items"). A batch is the unit a person sees, picks and restores to:
//! the board as of its `seq_last` is the board right after it.

use std::collections::BTreeMap;

use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;

use super::read::op_from_row;
use super::resolve::State;
use super::write::IMPORT_ACTOR;
use super::{BoardOp, history_summary, snapshot};
use crate::attribution::ChangeOrigin;
use crate::{Error, Result, Store};

/// Batches per page when the caller does not say.
pub const DEFAULT_HISTORY_LIMIT: usize = 50;
/// The most batches one page returns.
pub const MAX_HISTORY_LIMIT: usize = 200;

/// Who wrote a batch, as the History panel names them.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryWriter {
    /// `person`, `agent` (an in-app session's turn or `morgan mcp`) or `import`.
    pub kind: String,
    /// "You", the session's title, "Claude Code", or "Morgan" for the import.
    pub name: String,
    pub session_id: Option<String>,
    pub turn: Option<i64>,
}

/// One batch of a board's history.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryEntry {
    pub batch_id: String,
    pub seq_first: i64,
    /// Read the board at this seq to see it right after the batch.
    pub seq_last: i64,
    /// When the batch was written, in milliseconds since the Unix epoch.
    pub ts: i64,
    pub writer: HistoryWriter,
    /// What the batch did, without the writer: "moved 12 items", "added 4 shapes".
    pub summary: String,
    /// Ops in the batch.
    pub ops: usize,
}

/// A page of history, newest first.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryPage {
    pub entries: Vec<HistoryEntry>,
    /// Pass as `before` for the next (older) page; `None` when this page reaches the first batch.
    pub next_before: Option<i64>,
}

impl Store {
    /// The board's batches with `seq < before` (every batch when `None`), newest first, at most
    /// `limit` of them (`DEFAULT_HISTORY_LIMIT` when `None`, capped at `MAX_HISTORY_LIMIT`).
    pub fn board_history(
        &self,
        board_id: &str,
        limit: Option<usize>,
        before: Option<i64>,
    ) -> Result<HistoryPage> {
        let _span = tracing::info_span!("core.board_history", board_id).entered();
        if !super::write::has_ops(&self.conn, board_id)? {
            return Err(Error::DocMissing(board_id.to_owned()));
        }
        let limit = limit
            .unwrap_or(DEFAULT_HISTORY_LIMIT)
            .clamp(1, MAX_HISTORY_LIMIT);
        let (batches, more) = batches_before(&self.conn, board_id, before, limit)?;
        let state = snapshot::load(&self.conn, board_id, None, true)?.state;
        let mut names = SessionNames::new(&self.conn);
        let mut entries = Vec::with_capacity(batches.len());
        for ops in batches {
            entries.push(entry(&ops, &state, &mut names)?);
        }
        let next_before = more.then(|| entries.last().map(|e| e.seq_first)).flatten();
        Ok(HistoryPage {
            entries,
            next_before,
        })
    }
}

/// Up to `limit` batches before `before`, newest first, each in seq order, and whether older
/// batches remain. A batch is written in one transaction, so its seqs are contiguous.
fn batches_before(
    conn: &Connection,
    board_id: &str,
    before: Option<i64>,
    limit: usize,
) -> Result<(Vec<Vec<BoardOp>>, bool)> {
    let mut statement = conn.prepare_cached(
        "SELECT seq, record_id, record_type, \"set\", prev, batch_id, actor, message, ts
         FROM board_ops WHERE board_id = ?1 AND seq < ?2 ORDER BY seq DESC",
    )?;
    let mut rows = statement.query(params![board_id, before.unwrap_or(i64::MAX)])?;
    let mut batches: Vec<Vec<BoardOp>> = Vec::new();
    while let Some(row) = rows.next()? {
        let op = op_from_row(row, 0)?;
        if let Some(batch) = batches.last_mut().filter(|b| b[0].batch_id == op.batch_id) {
            batch.push(op);
        } else if batches.len() == limit {
            return Ok((reversed(batches), true));
        } else {
            batches.push(vec![op]);
        }
    }
    Ok((reversed(batches), false))
}

fn reversed(mut batches: Vec<Vec<BoardOp>>) -> Vec<Vec<BoardOp>> {
    for batch in &mut batches {
        batch.reverse();
    }
    batches
}

fn entry(ops: &[BoardOp], state: &State, names: &mut SessionNames<'_>) -> Result<HistoryEntry> {
    let (first, last) = (&ops[0], &ops[ops.len() - 1]);
    Ok(HistoryEntry {
        batch_id: first.batch_id.clone(),
        seq_first: first.seq,
        seq_last: last.seq,
        ts: last.ts,
        writer: writer(first, names)?,
        summary: history_summary::summarize(ops, state),
        ops: ops.len(),
    })
}

fn writer(op: &BoardOp, names: &mut SessionNames<'_>) -> Result<HistoryWriter> {
    let named = |kind: &str, name: &str| HistoryWriter {
        kind: kind.to_owned(),
        name: name.to_owned(),
        session_id: None,
        turn: None,
    };
    if op.actor == IMPORT_ACTOR {
        return Ok(named("import", "Morgan"));
    }
    Ok(match ChangeOrigin::of(op.message.as_deref()) {
        ChangeOrigin::Person => named("person", "You"),
        ChangeOrigin::Process => named("agent", &process_name(op.message.as_deref())),
        ChangeOrigin::Session(turn) => HistoryWriter {
            kind: "agent".to_owned(),
            name: names.title(&turn.session_id)?,
            session_id: Some(turn.session_id),
            turn: Some(turn.turn),
        },
    })
}

/// "Claude Code" for `mcp:claude-code`; another client's own name otherwise.
fn process_name(message: Option<&str>) -> String {
    let client = message
        .and_then(|m| m.strip_prefix("mcp:"))
        .unwrap_or_default();
    match client {
        "claude-code" => "Claude Code".to_owned(),
        "" => "Agent".to_owned(),
        other => other.to_owned(),
    }
}

/// Session titles, read once per session per page.
struct SessionNames<'c> {
    conn: &'c Connection,
    titles: BTreeMap<String, String>,
}

impl<'c> SessionNames<'c> {
    fn new(conn: &'c Connection) -> Self {
        Self {
            conn,
            titles: BTreeMap::new(),
        }
    }

    /// The session's title, as its edits are labelled in the app; "Agent" when it has none.
    fn title(&mut self, session_id: &str) -> Result<String> {
        if let Some(title) = self.titles.get(session_id) {
            return Ok(title.clone());
        }
        let title: Option<String> = self
            .conn
            .query_row(
                "SELECT title FROM sessions WHERE id = ?1",
                [session_id],
                |row| row.get(0),
            )
            .optional()?;
        let title = title
            .map(|t| t.trim().to_owned())
            .filter(|t| !t.is_empty())
            .unwrap_or_else(|| "Agent".to_owned());
        self.titles.insert(session_id.to_owned(), title.clone());
        Ok(title)
    }
}
