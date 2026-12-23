//! Issues set aside, and issues removed for good.

use morgan_issues_model::IssueKey;

use crate::CoreError;
use crate::tokens::Leases;
use crate::writes::Writing;

impl Writing<'_> {
    pub(crate) fn archive_issue(
        &mut self,
        key: IssueKey,
        archived: bool,
        leases: &Leases,
    ) -> Result<String, CoreError> {
        let mut issue = self.issue(key, leases)?;
        let done = if archived { "archived" } else { "restored" };
        if issue.archived != archived {
            issue.archived = archived;
            self.tx.put_issue(&issue)?;
            self.record(key, done.to_owned())?;
        }
        Ok(format!("{key} is {done}"))
    }

    /// Refused while a workspace of the issue exists: its folder may hold work not yet pushed.
    pub(crate) fn delete_issue(&mut self, key: IssueKey) -> Result<String, CoreError> {
        self.writer.owner_only("deletes issues")?;
        self.tx.issue(key)?.ok_or(CoreError::NoIssue(key))?;
        let workspaces = self.tx.workspaces()?;
        if let Some(of_it) = workspaces.iter().find(|w| w.issue == Some(key)) {
            return Err(CoreError::Invalid(format!(
                "{key} has the workspace `{}`: remove it first",
                of_it.name
            )));
        }
        self.tx.delete_issue(key)?;
        Ok(format!("Deleted {key}"))
    }
}
