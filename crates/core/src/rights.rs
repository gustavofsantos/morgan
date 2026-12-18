//! What a writer may write. The person writes anything. An agent with a token writes on the token's
//! board: any note no other agent's token holds, any line between such notes, and the board itself
//! only while no other agent holds a token on it, and any addendum on the board. An agent without a token only creates boards.

use std::collections::HashMap;

use serde_json::Value;

use crate::{CoreError, RecordKind, RecordRef};

pub(crate) const ASK: &str = "peça um token do quadro com token_acquire";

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
    /// The token's board, and the taskboard a note is sent to.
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

    /// Lets an agent writing with a token also write to `board`, the taskboard it sends a note to.
    pub fn widen(self, board: &str) -> Self {
        match self {
            Self::Token(mut grant) => {
                grant.boards.push(board.to_owned());
                Self::Token(grant)
            }
            other => other,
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
            Self::Diagram(_) => Err(CoreError::invalid(
                "um lote de diagrama não escreve quadros",
            )),
            Self::Mail if matches!(record.kind, RecordKind::Thread | RecordKind::Message) => Ok(()),
            Self::Mail => Err(CoreError::invalid(
                "uma mensagem só escreve threads e mensagens",
            )),
            Self::NewBoardOnly if creates && record.kind == RecordKind::Board => Ok(()),
            Self::NewBoardOnly => Err(CoreError::invalid(format!(
                "escrever num quadro pede um token de escrita: {ASK} e passe o token"
            ))),
        }
    }
}

impl Grant {
    fn allows(&self, record: RecordRef<'_>, value: &Value) -> Result<(), CoreError> {
        if !self.boards.iter().any(|board| board == record.board) {
            return Err(CoreError::invalid(format!(
                "este token é do quadro morgan://board/{}; para escrever em outro quadro, {ASK}",
                self.boards.first().map(String::as_str).unwrap_or_default()
            )));
        }
        match record.kind {
            RecordKind::Board => self.board_free(record.id),
            RecordKind::Diagram => Ok(()),
            RecordKind::Note => self.note_free(record.id),
            RecordKind::Line => ends(value)
                .into_iter()
                .try_for_each(|note| self.note_free(note)),
            // An addendum needs only the board: it does not hold its note.
            RecordKind::Addendum => Ok(()),
            RecordKind::Agent | RecordKind::Thread | RecordKind::Message => Err(
                CoreError::invalid("um token de quadro não escreve em mailboxes"),
            ),
            RecordKind::Project => Err(CoreError::invalid(
                "um token de quadro não escreve em projetos",
            )),
        }
    }

    fn board_free(&self, board: &str) -> Result<(), CoreError> {
        match self.shared.get(board) {
            None => Ok(()),
            Some(holder) => Err(CoreError::Locked(format!(
                "{holder} também está escrevendo neste quadro; o quadro em si muda quando só um \
                 agente tiver token nele"
            ))),
        }
    }

    fn note_free(&self, note: &str) -> Result<(), CoreError> {
        match self.taken.get(note) {
            None => Ok(()),
            Some(holder) => Err(CoreError::Locked(format!(
                "{holder} está escrevendo na nota morgan://note/{note}; escolha outra nota ou tente \
                 de novo quando terminar"
            ))),
        }
    }
}

/// The notes a write holds: the note itself, or the two ends of a line.
pub(crate) fn held(record: RecordRef<'_>, value: &Value) -> Vec<String> {
    match record.kind {
        RecordKind::Note => vec![record.id.to_owned()],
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
