use serde::{Deserialize, Serialize};

use crate::ColumnMark;

/// A board and the rules agents read to use it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Board {
    /// A slug of the name, fixed at creation.
    pub id: String,
    pub name: String,
    /// What the board is for.
    pub purpose: String,
    /// When an agent should file an issue here.
    pub create_when: String,
    /// The backlog: the column new issues start in, by id. Like the done one, it is never removed.
    pub intake: String,
    /// The column that means the work is finished, by id. It can be renamed and moved, not removed.
    pub done: String,
    /// In the order work flows.
    pub columns: Vec<Column>,
}

impl Board {
    #[must_use]
    pub fn column(&self, id: &str) -> Option<&Column> {
        self.columns.iter().find(|column| column.id == id)
    }

    /// The sign of a column. The backlog and the done column have their own; the others are told
    /// from their place between the two, unless chosen.
    #[must_use]
    pub fn mark_of(&self, id: &str) -> ColumnMark {
        let mut between = self
            .columns
            .iter()
            .filter(|column| column.id != self.intake && column.id != self.done);
        let at = between.position(|column| column.id == id);
        if id == self.intake {
            return ColumnMark::Backlog;
        }
        match self.column(id).zip(at) {
            _ if id == self.done => ColumnMark::Done,
            None => ColumnMark::default(),
            Some((column, at)) => column.mark.resolve(at, column.requires_comment),
        }
    }
}

/// One column. `purpose`, `enter_when` and `leave_when` guide; the two flags are enforced.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Column {
    pub id: String,
    pub name: String,
    pub purpose: String,
    pub enter_when: String,
    pub leave_when: String,
    /// An agent moving an issue here must say why.
    pub requires_comment: bool,
    /// When false, only the owner moves issues here.
    pub agents_can_move_here: bool,
    #[serde(default)]
    pub mark: ColumnMark,
}
