//! What crosses Morgan Issues' boundaries. No rules, no storage, no transport.

mod actor;
mod automation;
mod automation_run;
mod automation_view;
mod board;
mod command;
mod comment_id;
mod id;
mod issue;
mod mark;
mod priority;
mod project;
mod relation;
mod reply;
mod repository;
mod scope;
mod settings;
mod token;
mod whiteboard;
mod whiteboard_write;
mod workspace;

pub use actor::Actor;
pub use automation::{
    Access, AgentKind, AgentStep, Automation, Condition, NewIssueStep, Question, Step, Trigger,
    Weekday, needs_issue,
};
pub use automation_run::{AutomationRun, RunQuestion, RunState, RunStep};
pub use automation_view::{AutomationOp, AutomationReport, AutomationSummary};
pub use board::{Board, Column};
pub use command::{
    Auth, BoardPatch, ColumnPatch, Command, IssueDraft, IssuePatch, NewComment, Read, Write,
};
pub use comment_id::CommentId;
pub use id::{IssueKey, KEY_PREFIX, Target};
pub use issue::{Comment, Issue};
pub use mark::ColumnMark;
pub use priority::Priority;
pub use project::{Project, ProjectColor};
pub use relation::{Relation, RelationType, RelationView};
pub use reply::{
    BoardSummary, BoardView, Card, ColumnView, ErrorCode, Failure, HistoryEntry, IssueView,
    ProjectSummary, Reply,
};
pub use repository::{ProjectSetup, Repo};
pub use scope::Scope;
pub use settings::Settings;
pub use token::Grant;
pub use whiteboard::{
    ITEM_TEXT_MAX, ItemColor, ItemKind, Whiteboard, WhiteboardItem, WhiteboardLink,
    WhiteboardSummary,
};
pub use whiteboard_write::{ItemDraft, ItemPatch, WhiteboardWrite};
pub use workspace::{Workspace, WorkspaceOp, WorkspaceReport, Worktree};

/// The longest name of who writes, title and comment, in characters.
pub const NAME_MAX: usize = 40;
pub const TITLE_MAX: usize = 300;
pub const BODY_MAX: usize = 20_000;

/// Raised whenever a command or a reply changes shape. A newer client replaces an older daemon.
pub const PROTOCOL_VERSION: u32 = 21;

/// Set for every program a run starts, so that what it writes starts no automation.
pub const RUN_VAR: &str = "MORGAN_ISSUES_RUN";
