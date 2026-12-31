//! The port the rules write through.

use morgan_issues_model::{
    Board, Comment, CommentId, HistoryEntry, Issue, IssueKey, Project, Relation, RelationType,
    Settings, Whiteboard, Workspace,
};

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
    /// The issue with its comments, history and ties. Its number is not given again.
    fn delete_issue(&mut self, key: IssueKey) -> Result<(), StoreError>;
    /// The highest number ever given, deleted issues included.
    fn last_number(&self) -> Result<u32, StoreError>;
    fn comments(&self, issue: IssueKey) -> Result<Vec<Comment>, StoreError>;
    /// The issues where an agent offered answers and the owner said nothing since.
    fn asking(&self) -> Result<Vec<IssueKey>, StoreError>;
    fn add_comment(&mut self, comment: &Comment) -> Result<CommentId, StoreError>;
    fn history(&self, issue: IssueKey) -> Result<Vec<HistoryEntry>, StoreError>;
    fn add_history(&mut self, issue: IssueKey, entry: &HistoryEntry) -> Result<(), StoreError>;
    /// In the order they were made.
    fn relation_types(&self) -> Result<Vec<RelationType>, StoreError>;
    fn put_relation_type(&mut self, kind: &RelationType) -> Result<(), StoreError>;
    /// The type and every relation of it.
    fn remove_relation_type(&mut self, id: &str) -> Result<(), StoreError>;
    /// The relations with the issue on either side, oldest first.
    fn relations(&self, issue: IssueKey) -> Result<Vec<Relation>, StoreError>;
    fn add_relation(&mut self, relation: &Relation) -> Result<(), StoreError>;
    fn remove_relation(&mut self, relation: &Relation) -> Result<(), StoreError>;
    /// In the order they were made.
    fn projects(&self) -> Result<Vec<Project>, StoreError>;
    fn put_project(&mut self, project: &Project) -> Result<(), StoreError>;
    fn remove_project(&mut self, id: &str) -> Result<(), StoreError>;
    fn settings(&self) -> Result<Option<Settings>, StoreError>;
    fn put_settings(&mut self, settings: &Settings) -> Result<(), StoreError>;
    /// In the order they were made.
    fn workspaces(&self) -> Result<Vec<Workspace>, StoreError>;
    fn put_workspace(&mut self, workspace: &Workspace) -> Result<(), StoreError>;
    fn remove_workspace(&mut self, name: &str) -> Result<(), StoreError>;
    /// In the order they were made.
    fn whiteboards(&self) -> Result<Vec<Whiteboard>, StoreError>;
    fn put_whiteboard(&mut self, whiteboard: &Whiteboard) -> Result<(), StoreError>;
    fn remove_whiteboard(&mut self, id: &str) -> Result<(), StoreError>;
    fn commit(self: Box<Self>) -> Result<(), StoreError>;
}
