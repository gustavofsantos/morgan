//! Boards, notes, lines and changes, as clients see them.

use serde::{Deserialize, Serialize};

use crate::diagram::{Arrow, Diagram, EdgeKind};

/// Milliseconds since the Unix epoch.
pub type Millis = i64;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Default)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "lowercase")]
pub enum Layout {
    #[default]
    Whiteboard,
    Taskboard,
}

/// What a status means, whatever it is called: the five kinds every taskboard has, in this order.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "lowercase")]
pub enum StatusCategory {
    /// Not planned yet; new tasks land here.
    Backlog,
    /// Planned, not started.
    Unstarted,
    /// Being worked on; time in status counts here.
    Started,
    /// Done: the task is closed.
    Completed,
    /// Dropped: hidden from the board unless shown.
    Canceled,
}

impl StatusCategory {
    pub const ALL: [StatusCategory; 5] = [
        Self::Backlog,
        Self::Unstarted,
        Self::Started,
        Self::Completed,
        Self::Canceled,
    ];

    /// Whether a task in this category is closed: its agent stops and its time in status stops.
    pub fn is_closed(self) -> bool {
        matches!(self, Self::Completed | Self::Canceled)
    }
}

/// A taskboard status, one column of the board: a fixed id, a name the person can change and the
/// category that says what it means. A taskboard has at least one status of each category, and
/// exactly one canceled.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct Status {
    pub id: String,
    pub name: String,
    pub category: StatusCategory,
}

impl Status {
    pub fn new(id: impl Into<String>, name: impl Into<String>, category: StatusCategory) -> Self {
        Self {
            id: id.into(),
            name: name.into(),
            category,
        }
    }
}

/// How much a task matters, as in Linear. No priority shows as three dots.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Default)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "lowercase")]
pub enum Priority {
    #[default]
    None,
    Urgent,
    High,
    Medium,
    Low,
}

/// Who has a task: the person, or an agent of a mailbox, by the agent's id.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Assignee {
    Person,
    Agent { id: String },
}

/// Where an agent stands on a task it was given, read from the task's mailbox thread.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum RunState {
    /// The task is in the agent's mailbox, waiting for its run.
    Queued,
    /// The agent is running on it now.
    Working,
    /// The agent answered and the next word is the person's.
    NeedsYou,
    /// The agent answered with the task in the last started status, such as In Review.
    Review,
    /// The last run failed; the next message carries the same words again.
    Failed,
}

/// A task on a taskboard: its own record, not a note. `key` (like SUM-14) and `run` are filled on
/// read and never stored.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct Task {
    pub id: String,
    pub address: String,
    pub board_id: String,
    /// Its number on the board, from 1; never reused.
    pub number: u32,
    /// The board's prefix and the number, like SUM-14.
    #[serde(default)]
    pub key: String,
    pub title: String,
    /// Markdown.
    #[serde(default)]
    pub description: String,
    /// The id of its status.
    pub status: String,
    #[serde(default)]
    pub priority: Priority,
    #[serde(default)]
    pub assignee: Option<Assignee>,
    /// The mailbox thread of its agent, once an agent was given the task.
    #[serde(default)]
    pub thread_id: Option<String>,
    /// Its place among the tasks of its status (a fractional index).
    pub order: String,
    pub author: Author,
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub created_at: Millis,
    /// When it came into its status.
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub status_at: Millis,
    /// When it was closed (completed or canceled); `None` while open.
    #[serde(default)]
    #[cfg_attr(feature = "ts", ts(type = "number | null"))]
    pub closed_at: Option<Millis>,
    #[serde(default)]
    #[cfg_attr(feature = "ts", ts(type = "number | null"))]
    pub archived_at: Option<Millis>,
    /// The whiteboard note it was made from, if any.
    #[serde(default)]
    pub from_note: Option<String>,
    /// Where its agent stands; `None` without an agent or once closed.
    #[serde(default)]
    pub run: Option<RunState>,
    /// Its live comments, oldest first. Filled on read; never stored in the task.
    #[serde(default)]
    pub comments: Vec<Comment>,
}

/// A comment on a task, by the person or an agent: Markdown, as Linear's. Its own record, so writing
/// or removing one never touches the task and has its own Undo. Only its author edits it; the person
/// removes any, an agent only its own.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct Comment {
    pub id: String,
    pub address: String,
    pub task_id: String,
    /// The board of its task.
    pub board_id: String,
    pub body: String,
    pub author: Author,
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub created_at: Millis,
    #[serde(default)]
    #[cfg_attr(feature = "ts", ts(type = "number | null"))]
    pub edited_at: Option<Millis>,
    #[serde(default)]
    #[cfg_attr(feature = "ts", ts(type = "number | null"))]
    pub archived_at: Option<Millis>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct Board {
    pub id: String,
    pub address: String,
    pub title: String,
    pub layout: Layout,
    /// A taskboard's statuses, by category and then in the person's order; empty on a whiteboard.
    #[serde(default)]
    pub statuses: Vec<Status>,
    /// What a task's key starts with (SUM in SUM-14); empty on a whiteboard.
    #[serde(default)]
    pub prefix: String,
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub created_at: Millis,
    #[cfg_attr(feature = "ts", ts(type = "number | null"))]
    pub opened_at: Option<Millis>,
    #[cfg_attr(feature = "ts", ts(type = "number | null"))]
    pub archived_at: Option<Millis>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Default)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "lowercase")]
pub enum NoteColor {
    #[default]
    Yellow,
    Orange,
    Pink,
    Purple,
    Blue,
    Green,
    /// White; stored as "graphite" before V3, when it was a light grey.
    #[serde(alias = "graphite")]
    White,
}

/// An agent's work on a board: from the moment it gets a write token of the board until it gives it
/// back, the connection closes or the token ends unused. Its changes carry its id as `work`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct Work {
    pub id: String,
    /// The board's id.
    pub board: String,
    pub author: Author,
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub started_at: Millis,
    /// When it ended; `None` while the agent still holds the token.
    #[cfg_attr(feature = "ts", ts(type = "number | null"))]
    pub ended_at: Option<Millis>,
}

/// Who made a change: the person at the app, or an agent named by its MCP client.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Author {
    Person,
    Agent { name: String },
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct Note {
    pub id: String,
    pub address: String,
    pub board_id: String,
    pub text: String,
    pub color: NoteColor,
    pub author: Author,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    pub z: f64,
    /// The diagram this note is a member of. A note belongs to one diagram at most.
    #[serde(default)]
    pub diagram: Option<String>,
    /// A member's type: an id of its diagram's notation.
    #[serde(default)]
    pub node_type: Option<String>,
    /// A member's own colour; it replaces its type's colour behind the text.
    #[serde(default)]
    pub own_color: Option<NoteColor>,
    /// When the note was written.
    #[serde(default)]
    #[cfg_attr(feature = "ts", ts(type = "number | null"))]
    pub created_at: Option<Millis>,
    #[cfg_attr(feature = "ts", ts(type = "number | null"))]
    pub archived_at: Option<Millis>,
    /// The note's live addenda, oldest first. Filled on read; never stored in the note.
    #[serde(default)]
    pub addenda: Vec<Addendum>,
}

/// A dated piece of plain text added to a note after it was written (a branch, a PR, a result).
/// It is its own record: it never changes the note's text, has its own Undo and stays out of search.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct Addendum {
    pub id: String,
    pub address: String,
    pub note_id: String,
    /// The board of its note.
    pub board_id: String,
    pub text: String,
    pub author: Author,
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub created_at: Millis,
    #[cfg_attr(feature = "ts", ts(type = "number | null"))]
    pub archived_at: Option<Millis>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct Line {
    pub id: String,
    pub address: String,
    pub board_id: String,
    pub from: String,
    pub to: String,
    /// Common, typed or annotation. Set when the line is made, never inferred from its shape.
    #[serde(default)]
    pub edge: EdgeKind,
    /// The diagram of a typed connection.
    #[serde(default)]
    pub diagram: Option<String>,
    /// The connection type of a typed connection.
    #[serde(default)]
    pub edge_type: Option<String>,
    #[serde(default)]
    pub arrow: Option<Arrow>,
    #[serde(default)]
    pub label: Option<String>,
    #[cfg_attr(feature = "ts", ts(type = "number | null"))]
    pub archived_at: Option<Millis>,
}

/// A group of edits made at once, which Undo or Revert takes back together.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct Change {
    pub id: String,
    pub address: String,
    pub author: Author,
    pub connection: Option<String>,
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub started_at: Millis,
    /// The change this one reverts, if it is an Undo or a Revert.
    pub reverts: Option<String>,
    /// The work an agent did it in: the id of the write token it used, never the token itself.
    #[serde(default)]
    pub work: Option<String>,
}

/// A board with its live notes and lines, or its tasks.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct BoardContent {
    pub board: Board,
    pub notes: Vec<Note>,
    pub lines: Vec<Line>,
    #[serde(default)]
    pub diagrams: Vec<Diagram>,
    /// A taskboard's live tasks, by status and order.
    #[serde(default)]
    pub tasks: Vec<Task>,
}

/// Any item, as `read(uri)` returns it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Item {
    Board(BoardContent),
    Note(Note),
    Task(Task),
    Line(Line),
    Addendum(Addendum),
    Comment(Comment),
    Change(Change),
    Diagram(Diagram),
    Agent(crate::mail::Agent),
    Thread(crate::mail::ThreadContent),
    Message(crate::mail::Message),
    Project(crate::project::Project),
    Request(crate::request::ApprovalRequest),
}
