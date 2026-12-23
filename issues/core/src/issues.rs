use morgan_issues_model::{Board, Issue, IssueDraft, IssueKey, IssuePatch};

use crate::CoreError;
use crate::boards::find;
use crate::projects::existing;
use crate::text::{BODY_MAX, TITLE_MAX, optional, required};
use crate::tokens::Leases;
use crate::writes::Writing;

impl Writing<'_> {
    pub(crate) fn create_issue(&mut self, draft: &IssueDraft) -> Result<String, CoreError> {
        let parent = self.parent(draft.parent)?;
        let named = draft.board.as_deref();
        let board = self.board_for(named.or(parent.as_ref().map(|(of, _)| of.board.as_str())))?;
        self.writer.on_board(&board.id)?;
        let last = self.tx.issues()?.iter().map(|issue| issue.key.0).max();
        let issue = Issue {
            key: IssueKey(last.unwrap_or(0) + 1),
            board: board.id.clone(),
            column: board.intake.clone(),
            title: required("the title", &draft.title, TITLE_MAX)?,
            description: optional("the description", &draft.description, BODY_MAX)?,
            priority: draft.priority,
            project: self.project(
                draft
                    .project
                    .as_deref()
                    .or_else(|| parent.as_ref().and_then(|(of, _)| of.project.as_deref())),
            )?,
            author: self.writer.actor(),
            created_at: self.now,
            moved_at: self.now,
        };
        self.tx.put_issue(&issue)?;
        let column = column_name(&board, &issue.column);
        self.record(issue.key, format!("created in {column}"))?;
        if let Some((of, kind)) = parent {
            self.nest(&kind, issue.key, of.key)?;
        }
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

    /// A line of history for each attribute that is not what it was.
    fn changes(&self, before: &Issue, after: &Issue) -> Result<Vec<String>, CoreError> {
        let mut lines = Vec::new();
        if before.title != after.title {
            lines.push(format!("changed the title from “{}”", before.title));
        }
        if before.description != after.description {
            lines.push("changed the description".to_owned());
        }
        if before.priority != after.priority {
            lines.push(format!("set the priority to {}", after.priority.word()));
        }
        if before.project != after.project {
            lines.push(match after.project.as_deref() {
                Some(id) => format!(
                    "set the project to {}",
                    existing(self.tx.as_ref(), id)?.name
                ),
                None => "removed the project".to_owned(),
            });
        }
        Ok(lines)
    }

    pub(crate) fn issue(&self, key: IssueKey, leases: &Leases) -> Result<Issue, CoreError> {
        let issue = self.tx.issue(key)?.ok_or(CoreError::NoIssue(key))?;
        self.writer.on_issue(&issue.board, key, leases)?;
        Ok(issue)
    }

    pub(crate) fn edit_issue(
        &mut self,
        key: IssueKey,
        patch: &IssuePatch,
        leases: &Leases,
    ) -> Result<String, CoreError> {
        let mut issue = self.issue(key, leases)?;
        let before = issue.clone();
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
        for change in self.changes(&before, &issue)? {
            self.record(key, change)?;
        }
        Ok(format!("Saved {key}"))
    }
}

/// The name a person knows a column by.
pub(crate) fn column_name(board: &Board, id: &str) -> String {
    board
        .column(id)
        .map_or_else(|| id.to_owned(), |column| column.name.clone())
}
