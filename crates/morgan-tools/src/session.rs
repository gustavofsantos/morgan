//! `session.revert_turn`: undo what one in-app agent session turn changed.

use morgan_core::revert::{RevertedItem, SkippedItem, TurnRevert};
use rmcp::schemars;
use serde::{Deserialize, Serialize};

use crate::registry::{Tool, ToolContext, ToolError};

#[derive(Deserialize, schemars::JsonSchema)]
pub(crate) struct RevertTurnArgs {
    /// Session UUID, as the app shows it on the session's board node.
    pub(crate) session_id: String,
    /// The turn to undo: 1 for the first message of the session.
    pub(crate) turn: i64,
}

#[derive(Serialize, schemars::JsonSchema)]
pub(crate) struct Reverted {
    doc_id: String,
    /// `block`, `node`, `connection` or `doc`.
    target: String,
    target_id: String,
}

#[derive(Serialize, schemars::JsonSchema)]
pub(crate) struct Skipped {
    doc_id: String,
    target: String,
    target_id: String,
    /// Why it was left alone, for example that someone edited it after the agent.
    reason: String,
}

#[derive(Serialize, schemars::JsonSchema)]
pub(crate) struct RevertReport {
    session_id: String,
    turn: i64,
    /// Items put back as they were before the turn.
    reverted: Vec<Reverted>,
    /// Items left as they are because of a later edit; nothing was overwritten.
    skipped: Vec<Skipped>,
}

impl From<TurnRevert> for RevertReport {
    fn from(value: TurnRevert) -> Self {
        Self {
            session_id: value.session_id,
            turn: value.turn,
            reverted: value
                .reverted
                .into_iter()
                .map(
                    |RevertedItem {
                         doc_id,
                         target,
                         target_id,
                     }| Reverted {
                        doc_id,
                        target,
                        target_id,
                    },
                )
                .collect(),
            skipped: value
                .skipped
                .into_iter()
                .map(
                    |SkippedItem {
                         doc_id,
                         target,
                         target_id,
                         reason,
                     }| Skipped {
                        doc_id,
                        target,
                        target_id,
                        reason,
                    },
                )
                .collect(),
        }
    }
}

pub(crate) fn register(tools: &mut Vec<Tool>) {
    tools.push(Tool::new(
        "session.revert_turn",
        "Undo one turn of an in-app agent session: board and document edits go back to how they were before the turn, and edits made by people or other writers since are kept. Anything edited after the agent is skipped and listed. Blocks, nodes and connections the turn added are archived, not deleted. The revert is an ordinary change, and running it again changes nothing",
        session_revert_turn,
    ));
}

fn session_revert_turn(
    cx: &mut ToolContext<'_>,
    args: RevertTurnArgs,
) -> Result<RevertReport, ToolError> {
    Ok(RevertReport::from(
        cx.store.revert_turn(&args.session_id, args.turn)?,
    ))
}
