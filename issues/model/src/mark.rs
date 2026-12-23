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
    /// The sign to draw on a column that is not the done one: an automatic one is waiting where a
    /// move asks for a comment, to do on the first column and started elsewhere.
    #[must_use]
    pub fn resolve(self, at: usize, requires_comment: bool) -> Self {
        match self {
            Self::Auto if requires_comment => Self::Waiting,
            Self::Auto if at == 0 => Self::Todo,
            Self::Auto | Self::Done => Self::Started,
            chosen @ (Self::Backlog
            | Self::Todo
            | Self::Started
            | Self::Waiting
            | Self::Review
            | Self::Stopped) => chosen,
        }
    }
}
