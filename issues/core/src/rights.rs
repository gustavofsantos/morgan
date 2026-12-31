//! What a writer may do. The owner may do anything; an agent needs a token of the issue's board, and
//! never writes an issue another agent holds.

use morgan_issues_model::{Actor, Auth, IssueKey, Scope};

use crate::CoreError;
use crate::tokens::{Lease, Leases};

const ASK: &str = "Ask for one with: mi token request --name \"what you do\" <issue, board or mi://whiteboard/id>";

/// Who is writing, checked.
pub(crate) enum Writer {
    Owner,
    Agent(Lease),
}

impl Writer {
    pub(crate) fn new(auth: &Auth, leases: &Leases) -> Result<Self, CoreError> {
        match auth {
            Auth::Owner => Ok(Self::Owner),
            Auth::Token(token) => leases.find(token).cloned().map(Self::Agent).ok_or_else(|| {
                CoreError::Denied(format!("that token is unknown or expired. {ASK}"))
            }),
            Auth::Nothing => Err(CoreError::Denied(format!("writing needs a token. {ASK}"))),
        }
    }

    /// An agent already checked, to sign what was done in its name.
    pub(crate) fn named(name: &str) -> Self {
        Self::Agent(Lease::signing(name))
    }

    pub(crate) fn actor(&self) -> Actor {
        match self {
            Self::Owner => Actor::Owner,
            Self::Agent(lease) => Actor::Agent(lease.name.clone()),
        }
    }

    pub(crate) fn token(&self) -> Option<&str> {
        match self {
            Self::Owner => None,
            Self::Agent(lease) => Some(&lease.token),
        }
    }

    /// May write on the board.
    pub(crate) fn on_board(&self, board: &str) -> Result<(), CoreError> {
        self.within(&Scope::Board(board.to_owned()))
    }

    /// May write on the whiteboard.
    pub(crate) fn on_whiteboard(&self, whiteboard: &str) -> Result<(), CoreError> {
        self.within(&Scope::Whiteboard(whiteboard.to_owned()))
    }

    fn within(&self, wanted: &Scope) -> Result<(), CoreError> {
        match self {
            Self::Agent(lease) if lease.scope != *wanted => Err(CoreError::Denied(format!(
                "your token is for {}, not {}",
                named(&lease.scope),
                named(wanted)
            ))),
            Self::Owner | Self::Agent(_) => Ok(()),
        }
    }

    /// May write the issue: on its board, and nobody else holds it.
    pub(crate) fn on_issue(
        &self,
        board: &str,
        key: IssueKey,
        leases: &Leases,
    ) -> Result<(), CoreError> {
        self.on_board(board)?;
        let Self::Agent(lease) = self else {
            return Ok(());
        };
        match leases.holder(key) {
            Some(holder) if holder != lease.name => Err(CoreError::Held {
                holder: holder.to_owned(),
                what: key.to_string(),
            }),
            _ => Ok(()),
        }
    }

    pub(crate) fn owner_only(&self, what: &str) -> Result<(), CoreError> {
        match self {
            Self::Owner => Ok(()),
            Self::Agent(_) => Err(CoreError::Denied(format!("only the owner {what}"))),
        }
    }
}

fn named(scope: &Scope) -> String {
    match scope {
        Scope::Board(id) => format!("board `{id}`"),
        Scope::Whiteboard(id) => format!("whiteboard `{id}`"),
    }
}
