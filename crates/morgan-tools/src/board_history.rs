//! Board history tools (#154): list a board's batches, newest first, and restore an earlier
//! version as one new, undoable batch. `board.read` with `at_seq` reads a version.

use morgan_core::board_log::{HistoryEntry, HistoryPage};
use rmcp::schemars;
use serde::{Deserialize, Serialize};

use crate::registry::{Tool, ToolContext, ToolError};

#[derive(Deserialize, schemars::JsonSchema)]
struct HistoryArgs {
    /// Board UUID. Omit to use the board shown when the app launches.
    board_id: Option<String>,
    /// Batches to return, newest first: 50 when omitted, at most 200.
    limit: Option<usize>,
    /// Only batches before this seq: pass `next_before` from the previous page for older ones.
    before: Option<i64>,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct RestoreArgs {
    /// Board UUID. Omit to use the board shown when the app launches.
    board_id: Option<String>,
    /// The version to go back to: a history entry's `seq_last` (the board right after that batch).
    at_seq: i64,
}

#[derive(Serialize, schemars::JsonSchema)]
struct HistoryView {
    board_id: String,
    /// Newest first.
    entries: Vec<EntryView>,
    /// Pass as `before` to read older batches; absent when this page reaches the first one.
    #[serde(skip_serializing_if = "Option::is_none")]
    next_before: Option<i64>,
}

/// One batch: a set of ops written together (one drag, paste or tool call).
#[derive(Serialize, schemars::JsonSchema)]
struct EntryView {
    batch_id: String,
    seq_first: i64,
    /// Pass to `board.read` as `at_seq` to see the board right after this batch, or to
    /// `board.restore` to go back to it.
    seq_last: i64,
    /// When it was written, in ms since the Unix epoch.
    ts: i64,
    /// `person`, `agent` or `import`.
    writer_kind: String,
    /// "You" for the person, a session's title, "Claude Code", or "Morgan" for the import.
    writer: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    session_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    turn: Option<i64>,
    /// What it did, after the writer's name: "moved 12 items", "added 4 shapes".
    summary: String,
    ops: usize,
}

impl From<HistoryEntry> for EntryView {
    fn from(entry: HistoryEntry) -> Self {
        Self {
            batch_id: entry.batch_id,
            seq_first: entry.seq_first,
            seq_last: entry.seq_last,
            ts: entry.ts,
            writer_kind: entry.writer.kind,
            writer: entry.writer.name,
            session_id: entry.writer.session_id,
            turn: entry.writer.turn,
            summary: entry.summary,
            ops: entry.ops,
        }
    }
}

#[derive(Serialize, schemars::JsonSchema)]
struct RestoredView {
    board_id: String,
    /// Whether a batch was written; false when the board already matched that version.
    restored: bool,
    /// The restore's own batch seqs, so it shows in `board.history` and can be restored past.
    #[serde(skip_serializing_if = "Option::is_none")]
    seq_first: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    seq_last: Option<i64>,
}

pub(crate) fn register(tools: &mut Vec<Tool>) {
    tools.push(Tool::new(
        "board.history",
        "List a board's history, newest first: each batch of changes with who made it (the person, an agent session and turn, Claude Code) and a one-line summary. Read a version with board.read at_seq, go back to one with board.restore",
        board_history,
    ));
    tools.push(Tool::new(
        "board.restore",
        "Restore a board to an earlier version (a history entry's seq_last). Writes one new batch that sets every changed field back and archives items added since; nothing is deleted, so the restore shows in history and can be undone. Document and post-it text is not restored",
        board_restore,
    ));
}

/// The board's id, which must be on the op log: boards still on Automerge have no history.
fn history_board(cx: &mut ToolContext<'_>, board_id: Option<String>) -> Result<String, ToolError> {
    let board_id = match board_id {
        Some(id) => id,
        None => cx.store.default_board()?,
    };
    if !cx.store.board_on_op_log(&board_id)? {
        return Err(ToolError::InvalidParams(format!(
            "board {board_id} has no history yet; open it in Morgan once to move it onto the board log"
        )));
    }
    Ok(board_id)
}

fn board_history(cx: &mut ToolContext<'_>, args: HistoryArgs) -> Result<HistoryView, ToolError> {
    let board_id = history_board(cx, args.board_id)?;
    let HistoryPage {
        entries,
        next_before,
    } = cx.store.board_history(&board_id, args.limit, args.before)?;
    Ok(HistoryView {
        board_id,
        entries: entries.into_iter().map(EntryView::from).collect(),
        next_before,
    })
}

fn board_restore(cx: &mut ToolContext<'_>, args: RestoreArgs) -> Result<RestoredView, ToolError> {
    let board_id = history_board(cx, args.board_id)?;
    let range = cx.store.restore_board_version(&board_id, args.at_seq)?;
    Ok(RestoredView {
        board_id,
        restored: range.is_some(),
        seq_first: range.map(|r| r.seq_first),
        seq_last: range.map(|r| r.seq_last),
    })
}
