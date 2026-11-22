//! Who made a write: the Automerge actor id and change message a doc's edits carry, and the
//! per-turn record of the heads each agent turn started from and ended at.
//!
//! A caller that wants its writes attributed runs them inside [`with_attribution`]. Every doc the
//! store loads inside that scope is written under the scope's actor id and commits with its
//! message, so an agent's changes are told apart from a person's and from other agents'. An
//! agent turn also records, per touched doc, the heads before and after (`turn_heads`), which is
//! what reverting the turn needs (docs/spikes/43-revert-agent-turn.md).
//!
//! The scope is per thread: a tool call runs start to end on one thread, and the app's own UI
//! writes never run inside one, so they stay under the replica's own actor.

use std::cell::RefCell;

use automerge::{ActorId, ChangeHash};
use rusqlite::{Transaction, params};

use crate::{Result, Store};

/// One agent turn: the session and the user-message count the run answers (1 for the first).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TurnRef {
    pub session_id: String,
    pub turn: i64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Attribution {
    /// Automerge actor id bytes. One writer at a time per actor: Automerge numbers an actor's
    /// changes in sequence, so two live writers under one id would fork.
    pub actor: Vec<u8>,
    /// The Automerge change message.
    pub message: String,
    /// Set for an agent turn, to record its heads.
    pub turn: Option<TurnRef>,
    /// The name the app shows for the writer ("Ledger retry"), recorded with its activity.
    pub writer: String,
}

impl Attribution {
    /// An in-app agent session's turn: a stable actor id per session, `session:<id> turn:<n>`.
    pub fn session_turn(session_id: &str, turn: i64) -> Self {
        Self {
            actor: session_actor(session_id),
            message: turn_message(session_id, turn),
            turn: Some(TurnRef {
                session_id: session_id.to_owned(),
                turn,
            }),
            writer: String::new(),
        }
    }

    /// The name shown for this writer.
    pub fn with_writer(mut self, writer: impl Into<String>) -> Self {
        self.writer = writer.into();
        self
    }

    /// A writer that lives as long as its process, such as `morgan mcp`: a fresh random actor id
    /// (so it never forks with a previous run) and a fixed message, no turns.
    pub fn process(message: impl Into<String>) -> Self {
        Self {
            actor: uuid::Uuid::new_v4().as_bytes().to_vec(),
            message: message.into(),
            turn: None,
            writer: String::new(),
        }
    }
}

const SESSION_PREFIX: &str = "session:";
const TURN_SEPARATOR: &str = " turn:";
const MCP_PREFIX: &str = "mcp:";

/// The change message of `morgan mcp` writes.
pub const MCP_MESSAGE: &str = "mcp:claude-code";

/// The change message of an agent turn. Revert finds a turn's changes by it.
pub fn turn_message(session_id: &str, turn: i64) -> String {
    format!("{SESSION_PREFIX}{session_id}{TURN_SEPARATOR}{turn}")
}

/// Who wrote a change, read back from its message: the inverse of the messages above. A change
/// with no message, or one this module did not write, is a person's (the app's own replica).
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ChangeOrigin {
    Person,
    /// An in-app session's turn.
    Session(TurnRef),
    /// An agent with no session, such as `morgan mcp`.
    Process,
}

impl ChangeOrigin {
    pub fn of(message: Option<&str>) -> Self {
        let Some(message) = message else {
            return Self::Person;
        };
        if let Some(rest) = message.strip_prefix(SESSION_PREFIX) {
            return match rest
                .split_once(TURN_SEPARATOR)
                .and_then(|(id, turn)| Some((id, turn.parse().ok()?)))
            {
                Some((id, turn)) => Self::Session(TurnRef {
                    session_id: id.to_owned(),
                    turn,
                }),
                // A session message this version cannot read is still an agent's.
                None => Self::Process,
            };
        }
        if message.starts_with(MCP_PREFIX) {
            return Self::Process;
        }
        Self::Person
    }

    pub fn is_agent(&self) -> bool {
        !matches!(self, Self::Person)
    }

    pub fn session(&self) -> Option<&TurnRef> {
        match self {
            Self::Session(turn) => Some(turn),
            _ => None,
        }
    }
}

/// The actor id of a session: its UUID bytes, so the same session always writes as the same actor.
/// An id that is not a UUID is folded into 16 bytes.
pub fn session_actor(session_id: &str) -> Vec<u8> {
    if let Ok(id) = uuid::Uuid::parse_str(session_id) {
        return id.as_bytes().to_vec();
    }
    let mut folded = vec![0u8; 16];
    for (index, byte) in session_id.bytes().enumerate() {
        folded[index % 16] ^= byte.rotate_left((index / 16 % 8) as u32);
    }
    folded
}

thread_local! {
    static CURRENT: RefCell<Option<Attribution>> = const { RefCell::new(None) };
}

struct Restore(Option<Attribution>);

impl Drop for Restore {
    fn drop(&mut self) {
        CURRENT.with(|current| *current.borrow_mut() = self.0.take());
    }
}

/// Runs `f` with every doc the store loads on this thread attributed to `attribution`.
pub fn with_attribution<T>(attribution: Option<Attribution>, f: impl FnOnce() -> T) -> T {
    let previous = CURRENT.with(|current| current.replace(attribution));
    let _restore = Restore(previous);
    f()
}

pub(crate) fn current() -> Option<Attribution> {
    CURRENT.with(|current| current.borrow().clone())
}

/// A new empty doc, under the active scope's actor so even its first ops are attributed.
pub(crate) fn new_doc() -> automerge::AutoCommit {
    let mut doc = automerge::AutoCommit::new();
    if let Some(attribution) = current() {
        doc.set_actor(actor_id(&attribution));
    }
    doc
}

pub(crate) fn actor_id(attribution: &Attribution) -> ActorId {
    ActorId::from(attribution.actor.as_slice())
}

/// Heads as stored: a JSON array of change hashes.
fn heads_json(heads: &[ChangeHash]) -> String {
    serde_json::to_string(&heads.iter().map(ToString::to_string).collect::<Vec<_>>())
        .expect("strings serialize")
}

/// Records that `doc_id` moved from `before` to `after` in this turn. The first write of a turn
/// on a doc sets `heads_before`; later ones only move `heads_after`.
pub(crate) fn record_turn_heads(
    tx: &Transaction<'_>,
    turn: &TurnRef,
    doc_id: &str,
    before: &[ChangeHash],
    after: &[ChangeHash],
) -> Result<()> {
    tx.execute(
        "INSERT INTO turn_heads (session_id, turn, doc_id, heads_before, heads_after)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT (session_id, turn, doc_id) DO UPDATE SET heads_after = excluded.heads_after",
        params![
            turn.session_id,
            turn.turn,
            doc_id,
            heads_json(before),
            heads_json(after)
        ],
    )?;
    Ok(())
}

/// The heads one agent turn started from and ended at on one doc.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TurnDocHeads {
    pub doc_id: String,
    pub heads_before: Vec<String>,
    pub heads_after: Vec<String>,
}

/// Who wrote one change of a doc.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ChangeAuthor {
    pub hash: String,
    /// Hex of the actor id.
    pub actor: String,
    pub message: Option<String>,
}

impl Store {
    /// The docs a turn touched, with the heads before and after, in doc id order.
    pub fn turn_heads(&self, session_id: &str, turn: i64) -> Result<Vec<TurnDocHeads>> {
        let mut statement = self.conn.prepare(
            "SELECT doc_id, heads_before, heads_after FROM turn_heads
             WHERE session_id = ?1 AND turn = ?2 ORDER BY doc_id",
        )?;
        let parse =
            |json: String| -> Vec<String> { serde_json::from_str(&json).unwrap_or_default() };
        let rows = statement.query_map(params![session_id, turn], |row| {
            Ok(TurnDocHeads {
                doc_id: row.get(0)?,
                heads_before: parse(row.get(1)?),
                heads_after: parse(row.get(2)?),
            })
        })?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    /// Every change of a doc with its actor and message, in causal order. This reads the
    /// replayed doc, so it is the same after compaction folds the rows into a snapshot.
    pub fn change_authors(&self, doc_id: &str) -> Result<Vec<ChangeAuthor>> {
        let mut doc = crate::replay_doc(&self.conn, doc_id)?;
        Ok(doc
            .get_changes(&[])
            .into_iter()
            .map(|change| ChangeAuthor {
                hash: change.hash().to_string(),
                actor: change.actor_id().to_hex_string(),
                message: change.message().map(str::to_owned),
            })
            .collect())
    }
}
