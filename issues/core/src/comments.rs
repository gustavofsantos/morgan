use morgan_issues_model::{Comment, IssueKey};

use crate::CoreError;
use crate::text::{BODY_MAX, required};
use crate::tokens::Leases;
use crate::writes::Writing;

impl Writing<'_> {
    pub(crate) fn comment(
        &mut self,
        key: IssueKey,
        body: &str,
        leases: &Leases,
    ) -> Result<String, CoreError> {
        self.issue(key, leases)?;
        self.add_comment(key, body)?;
        self.touched = Some(key);
        Ok(format!("Comment added by {}", self.writer.actor().name()))
    }

    pub(crate) fn add_comment(&mut self, key: IssueKey, body: &str) -> Result<(), CoreError> {
        let comment = Comment {
            issue: key,
            author: self.writer.actor(),
            body: required("the comment", body, BODY_MAX)?,
            created_at: self.now,
        };
        Ok(self.tx.add_comment(&comment)?)
    }
}
