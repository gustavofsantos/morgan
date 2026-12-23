//! Moving an issue: to another column, or to a column of another board.

use morgan_issues_model::{Column, IssueKey, NewComment};

use crate::CoreError;
use crate::boards::find;
use crate::issues::column_name;
use crate::rights::Writer;
use crate::tokens::Leases;
use crate::writes::Writing;

/// Where a move goes, and why.
pub(crate) struct Move<'a> {
    pub board: Option<&'a str>,
    pub column: &'a str,
    pub comment: Option<&'a NewComment>,
}

impl Writing<'_> {
    pub(crate) fn move_issue(
        &mut self,
        key: IssueKey,
        to: &Move<'_>,
        leases: &Leases,
    ) -> Result<String, CoreError> {
        let mut issue = self.issue(key, leases)?;
        let board = find(self.tx.as_ref(), to.board.unwrap_or(&issue.board))?;
        let column = board.column(to.column).ok_or_else(|| CoreError::NoColumn {
            board: board.id.clone(),
            column: to.column.to_owned(),
        })?;
        self.may_enter(column, to.comment)?;
        let said = match to.comment {
            Some(comment) => format!(" (comment {})", self.add_comment(key, comment)?),
            None => String::new(),
        };
        let from = if issue.board == board.id {
            let was = column_name(&board, &issue.column);
            format!("{was} to {}", column.name)
        } else {
            let old = find(self.tx.as_ref(), &issue.board)?;
            let was = column_name(&old, &issue.column);
            format!("{} › {was} to {} › {}", old.name, board.name, column.name)
        };
        issue.board.clone_from(&board.id);
        issue.column.clone_from(&column.id);
        issue.moved_at = self.now;
        self.tx.put_issue(&issue)?;
        self.record(key, format!("moved it from {from}"))?;
        Ok(format!("{key} is in {}{said}", column.name))
    }

    /// The column's rules hold for agents; the owner goes where they like.
    fn may_enter(&self, column: &Column, comment: Option<&NewComment>) -> Result<(), CoreError> {
        if !matches!(self.writer, Writer::Agent(_)) {
            return Ok(());
        }
        if !column.agents_can_move_here {
            return Err(CoreError::Denied(format!(
                "only the owner moves an issue to {}",
                column.name
            )));
        }
        if column.requires_comment && comment.is_none() {
            return Err(CoreError::Invalid(format!(
                "moving to {} needs a reason: add --comment \"…\"",
                column.name
            )));
        }
        Ok(())
    }
}
