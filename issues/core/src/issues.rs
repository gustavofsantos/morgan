use morgan_issues_model::{Board, Issue, IssueDraft, IssueKey, IssuePatch, NewComment};

use crate::CoreError;
use crate::boards::find;
use crate::projects::existing;
use crate::rights::Writer;
use crate::text::{BODY_MAX, TITLE_MAX, optional, required};
use crate::tokens::Leases;
use crate::writes::Writing;

impl Writing<'_> {
    pub(crate) fn create_issue(&mut self, draft: &IssueDraft) -> Result<String, CoreError> {
        let board = self.board_for(draft.board.as_deref())?;
        self.writer.on_board(&board.id)?;
        let last = self.tx.issues()?.iter().map(|issue| issue.key.0).max();
        let issue = Issue {
            key: IssueKey(last.unwrap_or(0) + 1),
            board: board.id.clone(),
            column: board.intake.clone(),
            title: required("the title", &draft.title, TITLE_MAX)?,
            description: optional("the description", &draft.description, BODY_MAX)?,
            priority: draft.priority,
            project: self.project(draft.project.as_deref())?,
            author: self.writer.actor(),
            created_at: self.now,
            moved_at: self.now,
        };
        self.tx.put_issue(&issue)?;
        self.record(issue.key, format!("created in {}", issue.column))?;
        Ok(format!(
            "{} is in {} > {}",
            issue.key, board.id, issue.column
        ))
    }

    /// The board named, or the only one there is. Never a guess between several.
    fn board_for(&mut self, named: Option<&str>) -> Result<Board, CoreError> {
        if let Some(id) = named {
            return find(self.tx.as_ref(), id);
        }
        let mut boards = self.tx.boards()?;
        if boards.is_empty() {
            return Err(CoreError::Invalid(
                "there is no board yet: the owner has to create one".to_owned(),
            ));
        }
        match (boards.len(), boards.pop()) {
            (1, Some(only)) => Ok(only),
            _ => Err(CoreError::Invalid(
                "say which board with --board; see what each one is for with: mi board list"
                    .to_owned(),
            )),
        }
    }

    /// The project named, if any; an empty name is none.
    fn project(&self, named: Option<&str>) -> Result<Option<String>, CoreError> {
        let Some(id) = named.filter(|id| !id.is_empty()) else {
            return Ok(None);
        };
        Ok(Some(existing(self.tx.as_ref(), id)?.id))
    }

    pub(crate) fn issue(&self, key: IssueKey, leases: &Leases) -> Result<Issue, CoreError> {
        let issue = self.tx.issue(key)?.ok_or(CoreError::NoIssue(key))?;
        self.writer.on_issue(&issue.board, key, leases)?;
        Ok(issue)
    }

    pub(crate) fn move_issue(
        &mut self,
        key: IssueKey,
        to: &str,
        comment: Option<&NewComment>,
        leases: &Leases,
    ) -> Result<String, CoreError> {
        let mut issue = self.issue(key, leases)?;
        let board = find(self.tx.as_ref(), &issue.board)?;
        let column = board.column(to).ok_or_else(|| CoreError::NoColumn {
            board: board.id.clone(),
            column: to.to_owned(),
        })?;
        if matches!(self.writer, Writer::Agent(_)) {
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
        }
        if let Some(said) = comment {
            self.add_comment(key, said)?;
        }
        let from = std::mem::replace(&mut issue.column, column.id.clone());
        issue.moved_at = self.now;
        self.tx.put_issue(&issue)?;
        self.record(key, format!("moved from {from} to {}", column.id))?;
        Ok(format!("{key} is in {}", column.name))
    }

    pub(crate) fn edit_issue(
        &mut self,
        key: IssueKey,
        patch: &IssuePatch,
        leases: &Leases,
    ) -> Result<String, CoreError> {
        let mut issue = self.issue(key, leases)?;
        if let Some(title) = &patch.title {
            issue.title = required("the title", title, TITLE_MAX)?;
        }
        if let Some(description) = &patch.description {
            issue.description = optional("the description", description, BODY_MAX)?;
        }
        issue.priority = patch.priority.unwrap_or(issue.priority);
        if let Some(project) = patch.project.as_deref() {
            issue.project = self.project(Some(project))?;
        }
        self.tx.put_issue(&issue)?;
        self.record(key, "edited".to_owned())?;
        Ok(format!("Saved {key}"))
    }
}
