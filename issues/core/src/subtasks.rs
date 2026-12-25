//! Subtasks: issues tied to the one they are part of by a type of relation that nests.

use morgan_issues_model::{Issue, IssueKey, Relation, RelationType};

use crate::CoreError;
use crate::writes::Writing;

impl Writing<'_> {
    /// The issue a new one is to be part of, and the type of relation that says so.
    pub(crate) fn parent(
        &self,
        key: Option<IssueKey>,
    ) -> Result<Option<(Issue, RelationType)>, CoreError> {
        let Some(key) = key else {
            return Ok(None);
        };
        let issue = self.tx.issue(key)?.ok_or(CoreError::NoIssue(key))?;
        let kinds = self.tx.relation_types()?;
        let kind = kinds
            .into_iter()
            .find(|kind| kind.nests)
            .ok_or_else(|| CoreError::Invalid("no type of relation makes subtasks".to_owned()))?;
        Ok(Some((issue, kind)))
    }

    pub(crate) fn nest(
        &mut self,
        kind: &RelationType,
        child: IssueKey,
        parent: IssueKey,
    ) -> Result<(), CoreError> {
        self.tx.add_relation(&Relation {
            kind: kind.id.clone(),
            source: child,
            target: parent,
        })?;
        // The parent only gets the line of history: the writer comes to hold the subtask, not it.
        let touched = self.touched;
        self.record(parent, format!("added the subtask {child}"))?;
        self.touched = touched;
        Ok(())
    }
}
