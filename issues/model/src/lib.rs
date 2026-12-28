//! What crosses Morgan Issues' boundaries. No rules, no storage, no transport.

mod actor;
mod board;
mod command;
mod comment_id;
mod document;
mod id;
mod issue;
mod mark;
mod mention;
mod priority;
mod project;
mod relation;
mod reply;
mod repository;
mod settings;
mod token;
mod workspace;

pub use actor::Actor;
pub use board::{Board, Column};
pub use command::{
    Auth, BoardPatch, ColumnPatch, Command, DocumentWrite, IssueDraft, IssuePatch, NewComment,
    Read, Write,
};
pub use comment_id::CommentId;
pub use document::{Document, DocumentId, DocumentSummary, DocumentView, NamedIssue};
pub use id::{IssueKey, KEY_PREFIX, Target};
pub use issue::{Comment, Issue};
pub use mark::ColumnMark;
pub use mention::mentions;
pub use priority::Priority;
pub use project::{Project, ProjectColor};
pub use relation::{Relation, RelationType, RelationView};
pub use reply::{
    BoardSummary, BoardView, Card, ColumnView, ErrorCode, Failure, HistoryEntry, IssueView,
    ProjectSummary, Reply,
};
pub use repository::{ProjectSetup, Repo};
pub use settings::Settings;
pub use token::Grant;
pub use workspace::{Workspace, WorkspaceOp, WorkspaceReport, Worktree};

/// Raised whenever a command or a reply changes shape. A newer client replaces an older daemon.
pub const PROTOCOL_VERSION: u32 = 16;
