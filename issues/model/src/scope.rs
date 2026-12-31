use std::fmt;

use serde::{Deserialize, Serialize};

/// What a token lets an agent write on.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Scope {
    Board(String),
    Whiteboard(String),
}

/// Its address.
impl fmt::Display for Scope {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Board(id) => write!(formatter, "mi://board/{id}"),
            Self::Whiteboard(id) => write!(formatter, "mi://whiteboard/{id}"),
        }
    }
}
