//! The port the rules write through.

use morgan_issues_model::{Board, Comment, HistoryEntry, Issue, IssueKey};

#[derive(Debug, thiserror::Error)]
#[error("storage failed: {0}")]
pub struct StoreError(pub String);

pub trait Store: Send {
    /// Starts a transaction. Nothing is kept unless it is committed.
    ///
    /// # Errors
    /// When the storage cannot be reached.
    fn begin(&mut self) -> Result<Box<dyn Tx + '_>, StoreError>;
}

/// One transaction. Every method fails only when the storage does.
pub trait Tx {
    fn boards(&self) -> Result<Vec<Board>, StoreError>;
    fn put_board(&mut self, board: &Board) -> Result<(), StoreError>;
    fn remove_board(&mut self, id: &str) -> Result<(), StoreError>;
    /// Every issue, by number.
    fn issues(&self) -> Result<Vec<Issue>, StoreError>;
    fn issue(&self, key: IssueKey) -> Result<Option<Issue>, StoreError>;
    fn put_issue(&mut self, issue: &Issue) -> Result<(), StoreError>;
    fn comments(&self, issue: IssueKey) -> Result<Vec<Comment>, StoreError>;
    fn add_comment(&mut self, comment: &Comment) -> Result<(), StoreError>;
    fn history(&self, issue: IssueKey) -> Result<Vec<HistoryEntry>, StoreError>;
    fn add_history(&mut self, issue: IssueKey, entry: &HistoryEntry) -> Result<(), StoreError>;
    fn commit(self: Box<Self>) -> Result<(), StoreError>;
}
