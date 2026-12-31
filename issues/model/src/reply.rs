//! What comes back. Views are shaped for an agent: what it needs to act, in reading order.

use serde::{Deserialize, Serialize};

use crate::ColumnMark;
use crate::{
    Actor, AutomationReport, AutomationRun, AutomationSummary, CommentId, Grant, IssueKey,
    Priority, ProjectColor, ProjectSetup, RelationType, RelationView, Settings, Whiteboard,
    WhiteboardSummary, Workspace, WorkspaceReport,
};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Reply {
    Boards(Vec<BoardSummary>),
    Board(BoardView),
    Issues(Vec<Card>),
    Issue(Box<IssueView>),
    Token(Grant),
    RelationTypes(Vec<RelationType>),
    Projects(Vec<ProjectSummary>),
    Settings(Settings),
    Workspaces(Vec<Workspace>),
    Workspace(Box<WorkspaceReport>),
    Whiteboards(Vec<WhiteboardSummary>),
    Whiteboard(Box<Whiteboard>),
    Automations(Vec<AutomationSummary>),
    Automation(Box<AutomationReport>),
    Run(Box<AutomationRun>),
    Runs(Vec<AutomationRun>),
    /// The lines of a plan.
    Plan(Vec<String>),
    Done(String),
    Failed(Failure),
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Failure {
    pub code: ErrorCode,
    pub message: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ErrorCode {
    NotFound,
    Invalid,
    /// The write needs a token, or a right the token does not give.
    Denied,
    /// Another agent holds it.
    Held,
    Internal,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct BoardSummary {
    pub id: String,
    pub name: String,
    pub purpose: String,
    pub create_when: String,
    pub new_issues_start_in: String,
    pub done_column: String,
    pub issue_count: usize,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProjectSummary {
    pub id: String,
    pub name: String,
    pub color: ProjectColor,
    pub issue_count: usize,
    pub setup: ProjectSetup,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct BoardView {
    pub id: String,
    pub name: String,
    pub purpose: String,
    pub create_when: String,
    pub new_issues_start_in: String,
    pub done_column: String,
    /// In the order work flows.
    pub columns: Vec<ColumnView>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ColumnView {
    pub id: String,
    pub name: String,
    pub purpose: String,
    pub enter_when: String,
    pub leave_when: String,
    pub requires_comment: bool,
    pub agents_can_move_here: bool,
    /// The sign to draw, and what the owner chose for it.
    pub mark: ColumnMark,
    pub chosen_mark: ColumnMark,
    /// Top to bottom: urgent first, then the longest in the column.
    pub cards: Vec<Card>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Card {
    pub key: IssueKey,
    pub title: String,
    pub board: String,
    pub column: String,
    /// Its column's sign.
    pub mark: ColumnMark,
    pub priority: Priority,
    pub project: Option<String>,
    pub held_by: Option<String>,
    /// When it came into its column, in milliseconds since 1970.
    #[serde(default)]
    pub moved_at: u64,
    /// A question with answers as buttons that the owner has not answered.
    #[serde(default)]
    pub asks: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct IssueView {
    #[serde(default)]
    pub archived: bool,
    pub key: IssueKey,
    pub title: String,
    pub board: String,
    pub column: String,
    pub priority: Priority,
    pub project: Option<String>,
    pub held_by: Option<String>,
    pub description: String,
    pub relations: Vec<RelationView>,
    pub comments: Vec<HistoryEntry>,
    pub history: Vec<HistoryEntry>,
}

/// Something someone said or did, oldest first in its list.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct HistoryEntry {
    /// Set on a comment, not on a line of history.
    #[serde(default)]
    pub comment: Option<CommentId>,
    pub author: Actor,
    pub at: u64,
    pub text: String,
    /// The ready replies a comment offers; a line of history offers none.
    #[serde(default)]
    pub answers: Vec<String>,
}
