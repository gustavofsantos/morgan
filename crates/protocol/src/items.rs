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

/// A kanban column: a fixed id and a name the person can change. The columns `maybe` and `done`
/// are on every kanban: they can be renamed, recolored and moved, never removed.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct Column {
    pub id: String,
    pub name: String,
    /// A tint behind the column; none by default.
    #[serde(default)]
    pub color: Option<NoteColor>,
    /// Folded to a narrow strip; it still takes cards.
    #[serde(default)]
    pub collapsed: bool,
    /// How many cards the column should hold; a hint, never enforced.
    #[serde(default)]
    pub limit: Option<u32>,
}

impl Column {
    pub const MAYBE: &str = "maybe";
    pub const DONE: &str = "done";

    /// A column with no color, open and with no limit.
    pub fn new(id: impl Into<String>, name: impl Into<String>) -> Self {
        Self {
            id: id.into(),
            name: name.into(),
            color: None,
            collapsed: false,
            limit: None,
        }
    }

    /// Whether every kanban keeps this column.
    pub fn is_required(&self) -> bool {
        self.id == Self::MAYBE || self.id == Self::DONE
    }
}

/// How much a card matters. Normal shows nothing.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Default)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "lowercase")]
pub enum Priority {
    Low,
    #[default]
    Normal,
    Important,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct Board {
    pub id: String,
    pub address: String,
    pub title: String,
    pub layout: Layout,
    pub columns: Vec<Column>,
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
    pub column: Option<String>,
    pub order: Option<String>,
    pub origin_board_id: Option<String>,
    /// The diagram this note is a member of. A note belongs to one diagram at most.
    #[serde(default)]
    pub diagram: Option<String>,
    /// A member's type: an id of its diagram's notation.
    #[serde(default)]
    pub node_type: Option<String>,
    /// A member's own colour; it replaces its type's colour behind the text.
    #[serde(default)]
    pub own_color: Option<NoteColor>,
    /// A card's priority; notes on a whiteboard keep the default.
    #[serde(default)]
    pub priority: Priority,
    /// When the note was written.
    #[serde(default)]
    #[cfg_attr(feature = "ts", ts(type = "number | null"))]
    pub created_at: Option<Millis>,
    /// When a card came into its column. A card's lifetime counts from `created_at` and stops when
    /// it comes into `done`.
    #[serde(default)]
    #[cfg_attr(feature = "ts", ts(type = "number | null"))]
    pub column_at: Option<Millis>,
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
    /// The board of its note; it follows the note when the note is sent to a taskboard.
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

/// A board with its live notes and lines.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct BoardContent {
    pub board: Board,
    pub notes: Vec<Note>,
    pub lines: Vec<Line>,
    #[serde(default)]
    pub diagrams: Vec<Diagram>,
}

/// Any item, as `read(uri)` returns it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Item {
    Board(BoardContent),
    Note(Note),
    Line(Line),
    Addendum(Addendum),
    Change(Change),
    Diagram(Diagram),
    Agent(crate::mail::Agent),
    Thread(crate::mail::ThreadContent),
    Message(crate::mail::Message),
    Project(crate::project::Project),
}
