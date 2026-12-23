use serde::{Deserialize, Serialize};

/// The sign beside a column's name. It says where the work stands and enforces nothing.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ColumnMark {
    /// Told from the column's place and rules, never from its name.
    #[default]
    Auto,
    Backlog,
    Todo,
    Started,
    Waiting,
    Review,
    Done,
    Stopped,
}

impl ColumnMark {
    /// The sign to draw: an automatic one is waiting where a move asks for a comment, done on the
    /// last column, to do on the first and started in between.
    #[must_use]
    pub fn resolve(self, at: usize, columns: usize, requires_comment: bool) -> Self {
        if self != Self::Auto {
            return self;
        }
        if requires_comment {
            Self::Waiting
        } else if at == 0 {
            Self::Todo
        } else if at + 1 == columns {
            Self::Done
        } else {
            Self::Started
        }
    }
}
