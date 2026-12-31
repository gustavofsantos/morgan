//! What a run needs of the tracker, given by whoever holds it. Writes are signed with the
//! automation's name and have an agent's rights.

use std::path::PathBuf;

use morgan_issues_model::{BoardView, IssueKey, IssueView, Priority};

/// Why a write was not made.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Refusal {
    /// Another agent holds the issue: it may be given back.
    Held(String),
    Refused(String),
}

pub trait Tracker: Send + Sync {
    /// Every board as it is now.
    fn boards(&self) -> Vec<BoardView>;

    /// # Errors
    /// When there is no such issue.
    fn issue(&self, key: IssueKey) -> Result<IssueView, String>;

    /// # Errors
    /// What refused it.
    fn comment(
        &self,
        by: &str,
        issue: IssueKey,
        body: &str,
        answers: &[&str],
    ) -> Result<(), Refusal>;

    /// # Errors
    /// What refused it.
    fn move_to(&self, by: &str, issue: IssueKey, column: &str) -> Result<(), Refusal>;

    /// # Errors
    /// What refused it.
    fn file(&self, by: &str, board: &str, title: &str, priority: Priority) -> Result<(), Refusal>;

    /// The issue's workspace, made if it has none. None when its project has no repository.
    ///
    /// # Errors
    /// When it has one to make and that fails, or `cancelled` says to give up.
    fn folder(
        &self,
        issue: IssueKey,
        cancelled: &dyn Fn() -> bool,
    ) -> Result<Option<PathBuf>, String>;
}
