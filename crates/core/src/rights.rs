//! What a writer may write. The person writes anything. An agent with a token writes on the token's
//! board: any note or task no other agent's token holds, any line between such notes, and the board itself
//! only while no other agent holds a token on it, and any addendum on the board. An agent without a token only creates boards.

use std::collections::HashMap;

use serde_json::Value;

use crate::{CoreError, RecordKind, RecordRef};

pub(crate) const ASK: &str = "ask for the board's token with token_acquire";

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Right {
    /// The person: anything.
    Any,
    /// An agent with a token.
    Token(Grant),
    /// An agent writing a diagram's batch without a token: diagrams have no lock, so only the notes
    /// other agents' tokens hold are refused. The batch has no work of its own.
    Diagram(Grant),
    /// An agent without a token: only a new board.
    NewBoardOnly,
    /// Anyone writing to a mailbox: threads and messages, nothing else.
    Mail,
}

/// An agent's token, as it stands when a change starts.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Grant {
    /// The work the change belongs to.
    pub work: String,
    /// The token's board.
    pub boards: Vec<String>,
    /// Notes other agents' tokens hold, with the holder's name.
    pub taken: HashMap<String, String>,
    /// Boards other agents hold tokens on, with a holder's name.
    pub shared: HashMap<String, String>,
}

impl Right {
    /// The work a change belongs to.
    pub fn work(&self) -> Option<String> {
        match self {
            Self::Token(grant) => Some(grant.work.clone()),
            _ => None,
        }
    }

    /// Whether writing `record`, whole as `value`, is allowed. `creates` tells a write that creates it.
    pub fn allows(
        &self,
        record: RecordRef<'_>,
        value: &Value,
        creates: bool,
    ) -> Result<(), CoreError> {
        match self {
            Self::Any => Ok(()),
            Self::Token(grant) => grant.allows(record, value),
            Self::Diagram(grant) if record.kind != RecordKind::Board => grant.allows(record, value),
            Self::Diagram(_) => Err(CoreError::invalid("a diagram batch does not write boards")),
            Self::Mail
                if matches!(
                    record.kind,
                    RecordKind::Thread | RecordKind::Message | RecordKind::Request
                ) =>
            {
                Ok(())
            }
            Self::Mail => Err(CoreError::invalid(
                "a message only writes threads, messages and requests",
            )),
            Self::NewBoardOnly if creates && record.kind == RecordKind::Board => Ok(()),
            Self::NewBoardOnly => Err(CoreError::invalid(format!(
                "writing on a board needs a write token: {ASK} and pass the token"
            ))),
        }
    }
}

impl Grant {
    fn allows(&self, record: RecordRef<'_>, value: &Value) -> Result<(), CoreError> {
        if !self.boards.iter().any(|board| board == record.board) {
            return Err(CoreError::invalid(format!(
                "this token is for board morgan://board/{}; to write on another board, {ASK}",
                self.boards.first().map(String::as_str).unwrap_or_default()
            )));
        }
        match record.kind {
            RecordKind::Board => self.board_free(record.id),
            RecordKind::Diagram => Ok(()),
            RecordKind::Note | RecordKind::Task => self.item_free(record.kind, record.id),
            RecordKind::Line => ends(value)
                .into_iter()
                .try_for_each(|note| self.item_free(RecordKind::Note, note)),
            // An addendum needs only the board: it does not hold its note.
            RecordKind::Addendum => Ok(()),
            // A comment needs only the board: it does not hold its task.
            RecordKind::Comment => Ok(()),
            RecordKind::Agent | RecordKind::Thread | RecordKind::Message | RecordKind::Request => {
                Err(CoreError::invalid(
                    "a board token does not write to mailboxes",
                ))
            }
            RecordKind::Project => Err(CoreError::invalid(
                "a board token does not write to projects",
            )),
        }
    }

    fn board_free(&self, board: &str) -> Result<(), CoreError> {
        match self.shared.get(board) {
            None => Ok(()),
            Some(holder) => Err(CoreError::Locked(format!(
                "{holder} is also writing on this board; the board itself changes when only one agent holds a token on it"
            ))),
        }
    }

    fn item_free(&self, kind: RecordKind, id: &str) -> Result<(), CoreError> {
        match self.taken.get(id) {
            None => Ok(()),
            Some(holder) => Err(CoreError::Locked(format!(
                "{holder} is writing on morgan://{kind}/{id}; pick another item or try again when it finishes",
                kind = kind.as_str()
            ))),
        }
    }
}

/// The notes a write holds: the note itself, or the two ends of a line.
pub(crate) fn held(record: RecordRef<'_>, value: &Value) -> Vec<String> {
    match record.kind {
        RecordKind::Note | RecordKind::Task => vec![record.id.to_owned()],
        RecordKind::Line => ends(value).into_iter().map(str::to_owned).collect(),
        _ => Vec::new(),
    }
}

fn ends(line: &Value) -> Vec<&str> {
    ["from", "to"]
        .iter()
        .filter_map(|end| line.get(end).and_then(Value::as_str))
        .collect()
}
