//! What the columns and boards a step names by id are called.

use morgan_issues_model::{BoardView, Trigger};

pub(crate) struct Names<'a> {
    pub boards: &'a [BoardView],
    pub trigger: &'a Trigger,
}

impl Names<'_> {
    /// Every name the column goes by on the boards the run's issue can be on.
    pub(crate) fn column(&self, id: &str) -> String {
        let reached = self.boards.iter().filter(|board| match self.trigger {
            Trigger::Column { board: named, .. } => board.id == *named,
            Trigger::Manual | Trigger::Schedule { .. } => true,
        });
        let mut names: Vec<&str> = Vec::new();
        for column in reached.flat_map(|board| &board.columns) {
            if column.id == id && !names.contains(&column.name.as_str()) {
                names.push(&column.name);
            }
        }
        if names.is_empty() {
            id.to_owned()
        } else {
            names.join(" or ")
        }
    }

    pub(crate) fn board<'b>(&'b self, id: &'b str) -> &'b str {
        let found = self.boards.iter().find(|board| board.id == id);
        found.map_or(id, |board| board.name.as_str())
    }
}
