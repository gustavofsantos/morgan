use morgan_issues_model::{Board, Column, ColumnMark, ColumnPatch};

use crate::CoreError;
use crate::boards::find;
use crate::issues::column_name;
use crate::slug::slug;
use crate::text::{NAME_MAX, RULE_MAX, patch, required};
use crate::writes::Writing;

const COLUMNS_MAX: usize = 12;

fn position(board: &Board, column: &str) -> Result<usize, CoreError> {
    board
        .columns
        .iter()
        .position(|known| known.id == column)
        .ok_or_else(|| CoreError::NoColumn {
            board: board.id.clone(),
            column: column.to_owned(),
        })
}

impl Writing<'_> {
    pub(crate) fn add_column(
        &mut self,
        board: &str,
        name: &str,
        changes: &ColumnPatch,
    ) -> Result<String, CoreError> {
        self.writer.owner_only("changes columns")?;
        let mut board = find(self.tx.as_ref(), board)?;
        if board.columns.len() >= COLUMNS_MAX {
            return Err(CoreError::Invalid(format!(
                "a board has at most {COLUMNS_MAX} columns"
            )));
        }
        let name = required("the name", name, NAME_MAX)?;
        let column = Column {
            id: slug(&name, board.columns.iter().map(|column| column.id.as_str())),
            name,
            purpose: String::new(),
            enter_when: String::new(),
            leave_when: String::new(),
            requires_comment: false,
            agents_can_move_here: true,
            mark: ColumnMark::Auto,
        };
        let id = column.id.clone();
        board.columns.push(column);
        apply(&mut board, &id, changes)?;
        self.tx.put_board(&board)?;
        Ok(format!("Added column {id}"))
    }

    pub(crate) fn edit_column(
        &mut self,
        board: &str,
        column: &str,
        changes: &ColumnPatch,
    ) -> Result<String, CoreError> {
        self.writer.owner_only("changes columns")?;
        let mut board = find(self.tx.as_ref(), board)?;
        apply(&mut board, column, changes)?;
        self.tx.put_board(&board)?;
        Ok(format!("Saved column {column}"))
    }

    pub(crate) fn remove_column(
        &mut self,
        board: &str,
        column: &str,
        move_to: Option<&str>,
    ) -> Result<String, CoreError> {
        self.writer.owner_only("changes columns")?;
        let mut board = find(self.tx.as_ref(), board)?;
        let at = position(&board, column)?;
        if board.columns.len() == 1 {
            return Err(CoreError::Invalid("a board keeps one column".to_owned()));
        }
        if board.done == column {
            return Err(CoreError::Invalid(format!(
                "`{column}` is where issues are finished: it can be renamed, not removed"
            )));
        }
        let removed = board.columns.remove(at);
        self.rehome(&board, &removed, move_to)?;
        if board.intake == column
            && let Some(first) = board.columns.first()
        {
            board.intake.clone_from(&first.id);
        }
        self.tx.put_board(&board)?;
        Ok(format!("Removed column {column}"))
    }

    /// Sends the issues of a removed column to another one.
    fn rehome(&mut self, board: &Board, from: &Column, to: Option<&str>) -> Result<(), CoreError> {
        let mut stranded = self.tx.issues()?;
        stranded.retain(|issue| issue.board == board.id && issue.column == from.id);
        if stranded.is_empty() {
            return Ok(());
        }
        let Some(to) = to else {
            return Err(CoreError::Invalid(format!(
                "`{}` has {} issues: say where they go with --move-to",
                from.id,
                stranded.len()
            )));
        };
        position(board, to)?;
        for mut issue in stranded {
            to.clone_into(&mut issue.column);
            issue.moved_at = self.now;
            self.tx.put_issue(&issue)?;
            self.record(
                issue.key,
                format!("moved from {} to {}", from.name, column_name(board, to)),
            )?;
        }
        Ok(())
    }
}

fn apply(board: &mut Board, id: &str, changes: &ColumnPatch) -> Result<(), CoreError> {
    let at = position(board, id)?;
    let mut column = board.columns.remove(at);
    if let Some(name) = &changes.name {
        column.name = required("the name", name, NAME_MAX)?;
    }
    patch(
        &mut column.purpose,
        "the purpose",
        changes.purpose.as_deref(),
        RULE_MAX,
    )?;
    patch(
        &mut column.enter_when,
        "enter_when",
        changes.enter_when.as_deref(),
        RULE_MAX,
    )?;
    patch(
        &mut column.leave_when,
        "leave_when",
        changes.leave_when.as_deref(),
        RULE_MAX,
    )?;
    column.requires_comment = changes.requires_comment.unwrap_or(column.requires_comment);
    column.agents_can_move_here = changes
        .agents_can_move_here
        .unwrap_or(column.agents_can_move_here);
    column.mark = changes.mark.unwrap_or(column.mark);
    let to = changes.position.unwrap_or(at).min(board.columns.len());
    board.columns.insert(to, column);
    Ok(())
}
