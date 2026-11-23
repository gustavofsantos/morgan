//! Agent session commands for the board: create a session and read its run state.
//! Sessions live in the store the agent loop and `morgan mcp` share; the board node that shows
//! one is an ordinary node written through the board doc.

use morgan_core::sessions::{Session, SessionState};
use serde::Serialize;

use morgan_core::changes::{ActiveWriter, TurnChanges, TurnSummary};
use morgan_core::conflicts::BlockConflict;
use morgan_core::revert::TurnRevert;

use super::{AppState, lock};

/// Title a new session gets until the user names it.
const DEFAULT_TITLE: &str = "New session";

/// A session as the board shows it. `state` is `idle`, `running`, `completed`, `failed`,
/// `stopped` or `interrupted`.
#[derive(Debug, Serialize)]
pub(crate) struct SessionInfo {
    pub(crate) id: String,
    title: String,
    state: &'static str,
}

impl From<Session> for SessionInfo {
    fn from(session: Session) -> Self {
        Self {
            state: match session.state {
                SessionState::Idle => "idle",
                SessionState::Running => "running",
                SessionState::Completed => "completed",
                SessionState::Failed => "failed",
                SessionState::Stopped => "stopped",
                SessionState::Interrupted => "interrupted",
                SessionState::Paused => "paused",
            },
            id: session.id,
            title: session.title,
        }
    }
}

impl AppState {
    /// Creates an idle session. The model is chosen when a run starts, so settings hold a
    /// placeholder until then.
    pub(crate) fn create_session(&self, title: String) -> Result<SessionInfo, String> {
        let title = match title.trim() {
            "" => DEFAULT_TITLE,
            trimmed => trimmed,
        };
        let settings = serde_json::json!({
            "model": "default",
            "instructions": null,
            "reasoning_effort": null,
        });
        lock(self)?
            .store
            .create_session(title, settings)
            .map(SessionInfo::from)
            .map_err(|error| error.to_string())
    }

    /// The named sessions that exist, in the order asked. Unknown ids are left out.
    pub(crate) fn session_summaries(&self, ids: Vec<String>) -> Result<Vec<SessionInfo>, String> {
        let core = lock(self)?;
        Ok(ids
            .iter()
            .filter_map(|id| core.store.session(id).ok())
            .map(SessionInfo::from)
            .collect())
    }
}

/// What agents changed and who is writing: the Changes tab, the editing marks and the conflict card.
impl AppState {
    /// The turns of a session that edited something, newest first.
    pub(crate) fn session_turns(&self, session_id: String) -> Result<Vec<TurnSummary>, String> {
        lock(self)?
            .store
            .session_turns(&session_id)
            .map_err(|error| error.to_string())
    }

    /// What one turn changed, doc by doc and block by block.
    pub(crate) fn turn_changes(
        &self,
        session_id: String,
        turn: i64,
    ) -> Result<TurnChanges, String> {
        lock(self)?
            .store
            .turn_changes(&session_id, turn)
            .map_err(|error| error.to_string())
    }

    /// Undoes one turn, keeping later edits; items edited since are skipped and reported.
    pub(crate) fn revert_turn(&self, session_id: String, turn: i64) -> Result<TurnRevert, String> {
        lock(self)?
            .store
            .revert_turn(&session_id, turn)
            .map_err(|error| error.to_string())
    }

    /// The blocks and nodes an agent wrote to in the last few seconds.
    pub(crate) fn active_writers(&self) -> Result<Vec<ActiveWriter>, String> {
        lock(self)?
            .store
            .active_writers()
            .map_err(|error| error.to_string())
    }

    pub(crate) fn doc_conflicts(&self, doc_id: String) -> Result<Vec<BlockConflict>, String> {
        lock(self)?
            .store
            .doc_conflicts(&doc_id)
            .map_err(|error| error.to_string())
    }

    pub(crate) fn keep_both_versions(
        &self,
        doc_id: String,
        conflict_id: String,
    ) -> Result<(), String> {
        lock(self)?
            .store
            .keep_both(&doc_id, &conflict_id)
            .map_err(|error| error.to_string())
    }

    pub(crate) fn dismiss_conflict(
        &self,
        doc_id: String,
        conflict_id: String,
    ) -> Result<(), String> {
        lock(self)?
            .store
            .dismiss_conflict(&doc_id, &conflict_id)
            .map_err(|error| error.to_string())
    }
}
