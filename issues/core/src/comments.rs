use morgan_issues_model::{Comment, IssueKey, NewComment};

use crate::CoreError;
use crate::text::{ANSWER_MAX, ANSWERS_MAX, BODY_MAX, required};
use crate::tokens::Leases;
use crate::writes::Writing;

impl Writing<'_> {
    pub(crate) fn comment(
        &mut self,
        key: IssueKey,
        said: &NewComment,
        leases: &Leases,
    ) -> Result<String, CoreError> {
        self.issue(key, leases)?;
        self.add_comment(key, said)?;
        self.touched = Some(key);
        Ok(format!("Comment added by {}", self.writer.actor().name()))
    }

    pub(crate) fn add_comment(
        &mut self,
        key: IssueKey,
        said: &NewComment,
    ) -> Result<(), CoreError> {
        let comment = Comment {
            issue: key,
            author: self.writer.actor(),
            body: required("the comment", &said.body, BODY_MAX)?,
            answers: answers(&said.answers)?,
            created_at: self.now,
        };
        Ok(self.tx.add_comment(&comment)?)
    }
}

fn answers(offered: &[String]) -> Result<Vec<String>, CoreError> {
    if offered.len() > ANSWERS_MAX {
        return Err(CoreError::Invalid(format!(
            "offer at most {ANSWERS_MAX} answers"
        )));
    }
    offered
        .iter()
        .map(|answer| required("an answer", answer, ANSWER_MAX))
        .collect()
}
