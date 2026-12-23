use morgan_issues_model::{Board, BoardPatch, Column, ColumnMark};

use crate::slug::slug;
use crate::text::{NAME_MAX, RULE_MAX, patch, required};
use crate::writes::Writing;
use crate::{CoreError, Tx};

pub(crate) fn find(tx: &dyn Tx, id: &str) -> Result<Board, CoreError> {
    tx.boards()?
        .into_iter()
        .find(|board| board.id == id)
        .ok_or_else(|| CoreError::NoBoard(id.to_owned()))
}

/// The columns a new board starts with.
fn first_columns() -> Vec<Column> {
    let column = |id: &str, name: &str| Column {
        id: id.to_owned(),
        name: name.to_owned(),
        purpose: String::new(),
        enter_when: String::new(),
        leave_when: String::new(),
        requires_comment: false,
        agents_can_move_here: true,
        mark: ColumnMark::Auto,
    };
    vec![
        column("backlog", "Backlog"),
        column("todo", "Todo"),
        column("doing", "Doing"),
        Column {
            requires_comment: true,
            ..column("needs-me", "Needs me")
        },
        Column {
            agents_can_move_here: false,
            mark: ColumnMark::Auto,
            ..column("done", "Done")
        },
    ]
}

impl Writing<'_> {
    pub(crate) fn create_board(
        &mut self,
        name: &str,
        changes: &BoardPatch,
    ) -> Result<String, CoreError> {
        self.writer.owner_only("creates boards")?;
        let name = required("the name", name, NAME_MAX)?;
        let boards = self.tx.boards()?;
        let mut board = Board {
            id: slug(&name, boards.iter().map(|board| board.id.as_str())),
            name,
            purpose: String::new(),
            create_when: String::new(),
            intake: "backlog".to_owned(),
            done: "done".to_owned(),
            columns: first_columns(),
        };
        apply(&mut board, changes)?;
        self.tx.put_board(&board)?;
        Ok(format!("Created board {}", board.id))
    }

    pub(crate) fn edit_board(
        &mut self,
        id: &str,
        changes: &BoardPatch,
    ) -> Result<String, CoreError> {
        self.writer.owner_only("changes boards")?;
        let mut board = find(self.tx.as_ref(), id)?;
        apply(&mut board, changes)?;
        self.tx.put_board(&board)?;
        Ok(format!("Saved board {id}"))
    }

    /// Any board can go, the first one and the last one too. Issues are never thrown away with it.
    pub(crate) fn remove_board(
        &mut self,
        id: &str,
        move_to: Option<&str>,
    ) -> Result<String, CoreError> {
        self.writer.owner_only("removes boards")?;
        let board = find(self.tx.as_ref(), id)?;
        let mut stranded = self.tx.issues()?;
        stranded.retain(|issue| issue.board == board.id);
        if !stranded.is_empty() {
            let Some(to) = move_to.filter(|to| *to != board.id) else {
                return Err(CoreError::Invalid(format!(
                    "`{id}` has {} issues: say which board they go to with --move-to",
                    stranded.len()
                )));
            };
            let to = find(self.tx.as_ref(), to)?;
            for mut issue in stranded {
                issue.board.clone_from(&to.id);
                issue.column.clone_from(&to.intake);
                issue.moved_at = self.now;
                self.tx.put_issue(&issue)?;
                self.record(
                    issue.key,
                    format!("moved it from the board {} to {}", board.name, to.name),
                )?;
            }
        }
        self.tx.remove_board(&board.id)?;
        Ok(format!("Removed board {id}"))
    }
}

fn apply(board: &mut Board, changes: &BoardPatch) -> Result<(), CoreError> {
    if let Some(name) = &changes.name {
        board.name = required("the name", name, NAME_MAX)?;
    }
    patch(
        &mut board.purpose,
        "the purpose",
        changes.purpose.as_deref(),
        RULE_MAX,
    )?;
    patch(
        &mut board.create_when,
        "create_when",
        changes.create_when.as_deref(),
        RULE_MAX,
    )?;
    if let Some(done) = &changes.done {
        existing_column(board, done)?;
        if *done == board.intake {
            return Err(CoreError::Invalid(
                "new issues cannot start in the column where they are finished".to_owned(),
            ));
        }
        board.done.clone_from(done);
    }
    Ok(())
}

fn existing_column(board: &Board, id: &str) -> Result<(), CoreError> {
    if board.column(id).is_none() {
        return Err(CoreError::NoColumn {
            board: board.id.clone(),
            column: id.to_owned(),
        });
    }
    Ok(())
}
