use serde::{Deserialize, Serialize};

use crate::{Actor, CommentId, IssueKey, Priority};

/// An issue. It is on one board, in one of its columns.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Issue {
    pub key: IssueKey,
    pub board: String,
    pub column: String,
    pub title: String,
    /// Markdown.
    pub description: String,
    pub priority: Priority,
    /// A project's id.
    #[serde(default)]
    pub project: Option<String>,
    pub author: Actor,
    /// Milliseconds since 1970.
    pub created_at: u64,
    /// When it came into its column.
    pub moved_at: u64,
    /// Kept, but off its board and out of the lists until restored.
    #[serde(default)]
    pub archived: bool,
}

/// A comment on an issue, in Markdown.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Comment {
    /// Given by the store when the comment is added.
    #[serde(default)]
    pub id: CommentId,
    pub issue: IssueKey,
    pub author: Actor,
    pub body: String,
    /// Ready replies offered to the owner. Comments written before this have none.
    #[serde(default)]
    pub answers: Vec<String>,
    pub created_at: u64,
}
