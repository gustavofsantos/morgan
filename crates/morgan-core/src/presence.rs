//! Ephemeral, local awareness. Presence is not part of the Automerge document log.
use rusqlite::{OptionalExtension, params};

use crate::board::now_ms;
use crate::{Error, Result, Store};

pub const PRESENCE_TTL_MS: i64 = 5_000;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PresenceInput {
    pub doc_id: String,
    pub session_id: String,
    pub writer_name: String,
    pub block_id: String,
    /// Unicode scalar offsets within the same block, not byte or UTF-16 offsets.
    pub anchor: usize,
    pub head: usize,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Presence {
    pub doc_id: String,
    pub session_id: String,
    pub writer_name: String,
    pub block_id: String,
    pub anchor: usize,
    pub head: usize,
    pub updated_at: i64,
}

impl Store {
    /// Publish one session's latest selection; a new write replaces that session's old selection.
    /// This validates a content id through the SQLite index, without replaying the CRDT at heartbeat
    /// frequency. Block existence and offsets are interpreted against the receiver's current doc.
    pub fn put_presence(&self, input: &PresenceInput) -> Result<()> {
        if input.doc_id.is_empty()
            || input.session_id.is_empty()
            || input.writer_name.trim().is_empty()
            || input.block_id.is_empty()
            || input.doc_id.len() > 256
            || input.session_id.len() > 256
            || input.writer_name.len() > 256
            || input.block_id.len() > 256
        {
            return Err(Error::InvalidBoardEdit(
                "invalid presence identity or block".into(),
            ));
        }
        let anchor = i64::try_from(input.anchor)
            .map_err(|_| Error::InvalidBoardEdit("presence anchor is too large".into()))?;
        let head = i64::try_from(input.head)
            .map_err(|_| Error::InvalidBoardEdit("presence head is too large".into()))?;
        let kind: Option<String> = self
            .conn
            .query_row(
                "SELECT kind FROM docs WHERE id = ?1",
                [&input.doc_id],
                |row| row.get(0),
            )
            .optional()?;
        match kind.as_deref() {
            None => return Err(Error::DocMissing(input.doc_id.clone())),
            // A promoted post-it keeps its original index kind. Both content kinds are accepted.
            Some(kind) if crate::components::has_content_doc(kind) => (),
            _ => {
                return Err(Error::InvalidBoardEdit(
                    "presence requires a content document".into(),
                ));
            }
        }
        let now = now_ms();
        self.conn.execute(
            "DELETE FROM presence WHERE updated_at <= ?1",
            [now - PRESENCE_TTL_MS],
        )?;
        self.conn.execute(
            "INSERT INTO presence (doc_id, session_id, writer_name, block_id, anchor, head, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
             ON CONFLICT(doc_id, session_id) DO UPDATE SET writer_name=excluded.writer_name, block_id=excluded.block_id, anchor=excluded.anchor, head=excluded.head, updated_at=excluded.updated_at",
            params![input.doc_id, input.session_id, input.writer_name, input.block_id, anchor, head, now],
        )?;
        Ok(())
    }

    /// Non-expired selections, ordered by session id for stable clients.
    pub fn presence(&self, doc_id: &str) -> Result<Vec<Presence>> {
        let mut statement = self.conn.prepare("SELECT doc_id, session_id, writer_name, block_id, anchor, head, updated_at FROM presence WHERE doc_id = ?1 AND updated_at > ?2 ORDER BY session_id")?;
        let rows = statement.query_map(params![doc_id, now_ms() - PRESENCE_TTL_MS], |row| {
            Ok(Presence {
                doc_id: row.get(0)?,
                session_id: row.get(1)?,
                writer_name: row.get(2)?,
                block_id: row.get(3)?,
                anchor: usize::try_from(row.get::<_, i64>(4)?).map_err(|error| {
                    rusqlite::Error::FromSqlConversionFailure(
                        4,
                        rusqlite::types::Type::Integer,
                        Box::new(error),
                    )
                })?,
                head: usize::try_from(row.get::<_, i64>(5)?).map_err(|error| {
                    rusqlite::Error::FromSqlConversionFailure(
                        5,
                        rusqlite::types::Type::Integer,
                        Box::new(error),
                    )
                })?,
                updated_at: row.get(6)?,
            })
        })?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    pub fn clear_presence(&self, doc_id: &str, session_id: &str) -> Result<()> {
        self.conn.execute(
            "DELETE FROM presence WHERE doc_id = ?1 AND session_id = ?2",
            params![doc_id, session_id],
        )?;
        Ok(())
    }
}
