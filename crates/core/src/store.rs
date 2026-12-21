//! The port the core writes through. `store-sqlite` is the local adapter; the cloud brings another.

use morgan_protocol::{Author, Change, Millis};
use serde_json::Value;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum RecordKind {
    Board,
    Note,
    Task,
    Line,
    Diagram,
    Addendum,
    Comment,
    Agent,
    Project,
    Thread,
    Message,
    Request,
}

impl RecordKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Board => "board",
            Self::Note => "note",
            Self::Task => "task",
            Self::Line => "line",
            Self::Diagram => "diagram",
            Self::Addendum => "addendum",
            Self::Comment => "comment",
            Self::Agent => "agent",
            Self::Project => "project",
            Self::Thread => "thread",
            Self::Message => "message",
            Self::Request => "request",
        }
    }

    pub fn parse(text: &str) -> Option<Self> {
        match text {
            "board" => Some(Self::Board),
            "note" => Some(Self::Note),
            "task" => Some(Self::Task),
            "line" => Some(Self::Line),
            "diagram" => Some(Self::Diagram),
            "addendum" => Some(Self::Addendum),
            "comment" => Some(Self::Comment),
            "agent" => Some(Self::Agent),
            "project" => Some(Self::Project),
            "thread" => Some(Self::Thread),
            "message" => Some(Self::Message),
            "request" => Some(Self::Request),
            _ => None,
        }
    }
}

/// Which record: its kind, id and the board it belongs to (a board belongs to itself).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct RecordRef<'a> {
    pub kind: RecordKind,
    pub id: &'a str,
    pub board: &'a str,
}

/// One field of one record set to a value. `field` is empty when the op creates the record, with the
/// whole record in `value`. `prev` is what the field held before, for Undo.
#[derive(Clone, Debug, PartialEq)]
pub struct Op {
    /// Given by the store when appended; 0 before.
    pub seq: i64,
    pub change: String,
    pub kind: RecordKind,
    pub id: String,
    pub board: String,
    pub field: String,
    pub prev: Value,
    pub value: Value,
    pub at: Millis,
}

#[derive(Debug, thiserror::Error, PartialEq, Eq)]
#[error("{0}")]
pub struct StoreError(pub String);

/// A store of workspaces. Each write happens inside one transaction.
pub trait Store: Send {
    fn begin(&mut self) -> Result<Box<dyn Tx + '_>, StoreError>;
}

/// One transaction. Records are the current state of boards, notes and lines (JSON of the protocol
/// types), kept by the store as it appends ops; the op log is the history.
pub trait Tx {
    fn record(&self, ws: &str, kind: RecordKind, id: &str) -> Result<Option<Value>, StoreError>;
    /// Records of a kind, of one board when `board` is given, oldest first.
    fn records(
        &self,
        ws: &str,
        kind: RecordKind,
        board: Option<&str>,
    ) -> Result<Vec<Value>, StoreError>;
    /// The notes that are members of `diagram`, archived ones included, oldest first.
    fn members(&self, ws: &str, diagram: &str) -> Result<Vec<Value>, StoreError>;
    fn put_record(
        &mut self,
        ws: &str,
        record: RecordRef<'_>,
        value: &Value,
    ) -> Result<(), StoreError>;
    fn insert_change(&mut self, ws: &str, change: &Change) -> Result<(), StoreError>;
    fn change(&self, ws: &str, id: &str) -> Result<Option<Change>, StoreError>;
    /// Appends an op and returns its sequence number, which only grows.
    fn append_op(&mut self, ws: &str, op: &Op) -> Result<i64, StoreError>;
    /// The ops of a change, in the order they were written.
    fn ops(&self, ws: &str, change: &str) -> Result<Vec<Op>, StoreError>;
    /// The last op that wrote a field of a record.
    fn last_op(
        &self,
        ws: &str,
        kind: RecordKind,
        id: &str,
        field: &str,
    ) -> Result<Option<Op>, StoreError>;
    /// The last op that wrote any field of a record, creation included.
    fn last_item_op(&self, ws: &str, kind: RecordKind, id: &str) -> Result<Option<Op>, StoreError>;
    fn opened(&self, ws: &str) -> Result<Vec<(String, Millis)>, StoreError>;
    /// The notes the person wrote, with when they last did; the most recent first.
    fn touched(&self, ws: &str) -> Result<Vec<(String, Millis)>, StoreError>;
    /// Every author of a change, with how many changes and when the last one started.
    fn authors(&self, ws: &str) -> Result<Vec<(Author, u32, Millis)>, StoreError>;
    fn set_opened(&mut self, ws: &str, board: &str, at: Millis) -> Result<(), StoreError>;
    fn commit(self: Box<Self>) -> Result<(), StoreError>;
}
