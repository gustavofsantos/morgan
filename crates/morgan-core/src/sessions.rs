//! Session metadata and transcript are source data, independent of derived indexes.

use rusqlite::{OptionalExtension, TransactionBehavior, params};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::{
    Error, Result, Store,
    board::{new_id, now_ms},
};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SessionState {
    Idle,
    Running,
    Completed,
    Failed,
    Stopped,
    /// The app quit, or died, while a run was active. Nothing resumes it by itself.
    Interrupted,
    /// The run stopped at its budget or at a plan usage limit. What was queued behind it waits;
    /// the person continues it (or sends a message) when ready.
    Paused,
}

impl SessionState {
    fn as_str(self) -> &'static str {
        match self {
            Self::Idle => "idle",
            Self::Running => "running",
            Self::Completed => "completed",
            Self::Failed => "failed",
            Self::Stopped => "stopped",
            Self::Interrupted => "interrupted",
            Self::Paused => "paused",
        }
    }

    fn parse(value: &str) -> Result<Self> {
        match value {
            "idle" => Ok(Self::Idle),
            "running" => Ok(Self::Running),
            "completed" => Ok(Self::Completed),
            "failed" => Ok(Self::Failed),
            "stopped" => Ok(Self::Stopped),
            "interrupted" => Ok(Self::Interrupted),
            "paused" => Ok(Self::Paused),
            _ => Err(Error::InvalidSessionData),
        }
    }
}

#[derive(Clone, PartialEq, Serialize, Deserialize)]
pub struct Session {
    pub id: String,
    pub title: String,
    pub state: SessionState,
    pub agent_settings: Value,
    pub created_at: i64,
    pub archived_at: Option<i64>,
}

#[derive(Clone, PartialEq, Serialize, Deserialize)]
pub struct SessionItem {
    pub seq: i64,
    pub kind: String,
    pub payload: Value,
}

impl Store {
    pub fn create_session(&mut self, title: &str, agent_settings: Value) -> Result<Session> {
        let session = Session {
            id: new_id(),
            title: title.to_owned(),
            state: SessionState::Idle,
            agent_settings,
            created_at: now_ms(),
            archived_at: None,
        };
        let settings = serde_json::to_string(&session.agent_settings)
            .map_err(|_| Error::InvalidSessionData)?;
        self.conn.execute(
            "INSERT INTO sessions (id, title, state, agent_settings, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![session.id, session.title, session.state.as_str(), settings, session.created_at],
        )?;
        Ok(session)
    }

    pub fn session(&self, id: &str) -> Result<Session> {
        let row: Option<(String, String, String, i64, Option<i64>)> = self.conn.query_row(
            "SELECT title, state, agent_settings, created_at, archived_at FROM sessions WHERE id = ?1",
            [id], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?)),
        ).optional()?;
        let (title, state, settings, created_at, archived_at) = row.ok_or(Error::SessionMissing)?;
        Ok(Session {
            id: id.to_owned(),
            title,
            state: SessionState::parse(&state)?,
            agent_settings: serde_json::from_str(&settings)
                .map_err(|_| Error::InvalidSessionData)?,
            created_at,
            archived_at,
        })
    }

    /// Marks every session still `running` as `interrupted` and returns their ids. Runs live only
    /// while the app is open, so at launch such a session lost its run to a quit or a crash.
    pub fn interrupt_running_sessions(&mut self) -> Result<Vec<String>> {
        let tx = self
            .conn
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let ids = {
            let mut statement = tx.prepare("SELECT id FROM sessions WHERE state = 'running'")?;
            statement
                .query_map([], |row| row.get::<_, String>(0))?
                .collect::<std::result::Result<Vec<_>, _>>()?
        };
        tx.execute(
            "UPDATE sessions SET state = 'interrupted' WHERE state = 'running'",
            [],
        )?;
        tx.commit()?;
        Ok(ids)
    }

    pub fn update_session(&mut self, session: &Session) -> Result<()> {
        let settings = serde_json::to_string(&session.agent_settings)
            .map_err(|_| Error::InvalidSessionData)?;
        let changed = self.conn.execute(
            "UPDATE sessions SET title = ?2, state = ?3, agent_settings = ?4, archived_at = ?5 WHERE id = ?1",
            params![session.id, session.title, session.state.as_str(), settings, session.archived_at],
        )?;
        if changed == 0 {
            return Err(Error::SessionMissing);
        }
        Ok(())
    }

    /// The session's token totals as its agent loop last stored them, or `None` before the first.
    /// The loop owns the JSON shape (`morgan_agent::session::SessionUsage`).
    pub fn session_usage(&self, id: &str) -> Result<Option<Value>> {
        self.require_session(id)?;
        let usage: Option<String> = self
            .conn
            .query_row(
                "SELECT usage FROM session_usage WHERE session_id = ?1",
                [id],
                |row| row.get(0),
            )
            .optional()?;
        usage
            .map(|usage| serde_json::from_str(&usage).map_err(|_| Error::InvalidSessionData))
            .transpose()
    }

    /// Replaces the session's token totals.
    pub fn set_session_usage(&mut self, id: &str, usage: &Value) -> Result<()> {
        self.require_session(id)?;
        let usage = serde_json::to_string(usage).map_err(|_| Error::InvalidSessionData)?;
        self.conn.execute(
            "INSERT INTO session_usage (session_id, usage) VALUES (?1, ?2)
             ON CONFLICT (session_id) DO UPDATE SET usage = excluded.usage",
            params![id, usage],
        )?;
        Ok(())
    }

    fn require_session(&self, id: &str) -> Result<()> {
        let exists: bool = self.conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM sessions WHERE id = ?1)",
            [id],
            |row| row.get(0),
        )?;
        if exists {
            Ok(())
        } else {
            Err(Error::SessionMissing)
        }
    }

    /// Appends exactly one completed item, rejecting a stale transcript position.
    pub fn append_session_item(
        &mut self,
        id: &str,
        expected_seq: i64,
        kind: &str,
        payload: &Value,
    ) -> Result<()> {
        let payload = serde_json::to_string(payload).map_err(|_| Error::InvalidSessionData)?;
        let tx = self
            .conn
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let exists: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM sessions WHERE id = ?1)",
            [id],
            |row| row.get(0),
        )?;
        if !exists {
            return Err(Error::SessionMissing);
        }
        let actual: i64 = tx.query_row(
            "SELECT COALESCE(MAX(seq) + 1, 0) FROM session_items WHERE session_id = ?1",
            [id],
            |row| row.get(0),
        )?;
        if actual != expected_seq {
            return Err(Error::SessionSequenceConflict {
                expected: expected_seq,
                actual,
            });
        }
        tx.execute(
            "INSERT INTO session_items (session_id, seq, kind, payload) VALUES (?1, ?2, ?3, ?4)",
            params![id, expected_seq, kind, payload],
        )?;
        tx.commit()?;
        Ok(())
    }

    pub fn session_items(&self, id: &str) -> Result<Vec<SessionItem>> {
        // Distinguish an empty transcript from a missing session.
        let exists: bool = self.conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM sessions WHERE id = ?1)",
            [id],
            |row| row.get(0),
        )?;
        if !exists {
            return Err(Error::SessionMissing);
        }
        let mut statement = self.conn.prepare(
            "SELECT seq, kind, payload FROM session_items WHERE session_id = ?1 ORDER BY seq",
        )?;
        let rows = statement.query_map([id], |row| {
            Ok((row.get(0)?, row.get(1)?, row.get::<_, String>(2)?))
        })?;
        rows.map(|row| {
            let (seq, kind, payload) = row?;
            Ok(SessionItem {
                seq,
                kind,
                payload: serde_json::from_str(&payload).map_err(|_| Error::InvalidSessionData)?,
            })
        })
        .collect()
    }
}
