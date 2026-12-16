use morgan_protocol::{ErrorBody, ErrorCode};

use crate::{Refusal, StoreError};

#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum CoreError {
    #[error("{0} não existe")]
    NotFound(String),
    #[error("{0}")]
    Invalid(String),
    /// Another agent's write token holds the note, or shares the board being changed.
    #[error("{0}")]
    Locked(String),
    /// A diagram batch refused, with the code and detail an agent needs.
    #[error("{0}")]
    Refused(Refusal),
    /// An agent tried to remove an addendum someone else added.
    #[error("not_author: {0}")]
    NotAuthor(String),
    #[error("o armazenamento falhou: {0}")]
    Store(#[from] StoreError),
}

impl CoreError {
    pub fn not_found(what: impl Into<String>) -> Self {
        Self::NotFound(what.into())
    }

    pub fn invalid(why: impl Into<String>) -> Self {
        Self::Invalid(why.into())
    }

    pub fn body(&self) -> ErrorBody {
        let code = match self {
            Self::NotFound(_) => ErrorCode::NotFound,
            Self::Invalid(_) => ErrorCode::Invalid,
            Self::Locked(_) => ErrorCode::Locked,
            Self::Refused(_) => ErrorCode::Invalid,
            Self::NotAuthor(_) => ErrorCode::NotAuthor,
            Self::Store(_) => ErrorCode::Internal,
        };
        ErrorBody {
            code,
            message: self.to_string(),
        }
    }
}
