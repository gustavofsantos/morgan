use morgan_issues_model::{DocumentId, ErrorCode, Failure, IssueKey};

use crate::StoreError;

/// Why a command was refused. The message tells an agent what to do next.
#[derive(Debug, thiserror::Error)]
pub enum CoreError {
    #[error("no issue {0}")]
    NoIssue(IssueKey),
    #[error("no document {0}; see them with: mi doc list")]
    NoDocument(DocumentId),
    #[error("no board `{0}`; see them with: mi board list")]
    NoBoard(String),
    #[error("no column `{column}` on board `{board}`; see them with: mi board show {board}")]
    NoColumn { board: String, column: String },
    #[error("{0}")]
    Invalid(String),
    #[error("{0}")]
    Denied(String),
    #[error("{holder} is writing {what}. Try again when it is done.")]
    Held { holder: String, what: String },
    #[error(transparent)]
    Store(#[from] StoreError),
}

impl CoreError {
    #[must_use]
    pub fn failure(&self) -> Failure {
        let code = match self {
            Self::NoIssue(_) | Self::NoDocument(_) | Self::NoBoard(_) | Self::NoColumn { .. } => {
                ErrorCode::NotFound
            }
            Self::Invalid(_) => ErrorCode::Invalid,
            Self::Denied(_) => ErrorCode::Denied,
            Self::Held { .. } => ErrorCode::Held,
            Self::Store(_) => ErrorCode::Internal,
        };
        Failure {
            code,
            message: self.to_string(),
        }
    }
}
