//! `morgan://<kind>/<id>`: the name of an item, not its location. A note keeps its address when it
//! moves to another board.

use std::fmt;
use std::str::FromStr;

/// The kinds of item an address can name.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Kind {
    Board,
    Note,
    Task,
    Line,
    Addendum,
    Comment,
    Change,
    Diagram,
    Agent,
    Project,
    Thread,
    Message,
    Request,
}

impl Kind {
    pub fn as_str(self) -> &'static str {
        match self {
            Kind::Board => "board",
            Kind::Note => "note",
            Kind::Task => "task",
            Kind::Line => "line",
            Kind::Addendum => "addendum",
            Kind::Comment => "comment",
            Kind::Change => "change",
            Kind::Diagram => "diagram",
            Kind::Agent => "agent",
            Kind::Project => "project",
            Kind::Thread => "thread",
            Kind::Message => "message",
            Kind::Request => "request",
        }
    }

    fn parse(text: &str) -> Option<Self> {
        match text {
            "board" => Some(Kind::Board),
            "note" => Some(Kind::Note),
            "task" => Some(Kind::Task),
            "line" => Some(Kind::Line),
            "addendum" => Some(Kind::Addendum),
            "comment" => Some(Kind::Comment),
            "change" => Some(Kind::Change),
            "diagram" => Some(Kind::Diagram),
            "agent" => Some(Kind::Agent),
            "project" => Some(Kind::Project),
            "thread" => Some(Kind::Thread),
            "message" => Some(Kind::Message),
            "request" => Some(Kind::Request),
            _ => None,
        }
    }
}

/// A parsed `morgan://<kind>/<id>`.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct Address {
    pub kind: Kind,
    pub id: String,
}

/// Why a string is not an address.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AddressError(pub String);

impl fmt::Display for AddressError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for AddressError {}

pub const SCHEME: &str = "morgan://";

impl Address {
    pub fn new(kind: Kind, id: impl Into<String>) -> Self {
        Self {
            kind,
            id: id.into(),
        }
    }

    pub fn board(id: &str) -> String {
        Self::new(Kind::Board, id).to_string()
    }

    pub fn note(id: &str) -> String {
        Self::new(Kind::Note, id).to_string()
    }

    pub fn task(id: &str) -> String {
        Self::new(Kind::Task, id).to_string()
    }

    pub fn line(id: &str) -> String {
        Self::new(Kind::Line, id).to_string()
    }

    pub fn addendum(id: &str) -> String {
        Self::new(Kind::Addendum, id).to_string()
    }

    pub fn comment(id: &str) -> String {
        Self::new(Kind::Comment, id).to_string()
    }

    pub fn change(id: &str) -> String {
        Self::new(Kind::Change, id).to_string()
    }

    pub fn diagram(id: &str) -> String {
        Self::new(Kind::Diagram, id).to_string()
    }

    pub fn agent(id: &str) -> String {
        Self::new(Kind::Agent, id).to_string()
    }

    pub fn project(id: &str) -> String {
        Self::new(Kind::Project, id).to_string()
    }

    pub fn thread(id: &str) -> String {
        Self::new(Kind::Thread, id).to_string()
    }

    pub fn message(id: &str) -> String {
        Self::new(Kind::Message, id).to_string()
    }

    pub fn request(id: &str) -> String {
        Self::new(Kind::Request, id).to_string()
    }
}

impl fmt::Display for Address {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{SCHEME}{}/{}", self.kind.as_str(), self.id)
    }
}

impl FromStr for Address {
    type Err = AddressError;

    fn from_str(text: &str) -> Result<Self, Self::Err> {
        let rest = text
            .strip_prefix(SCHEME)
            .ok_or_else(|| AddressError(format!("`{text}` does not start with {SCHEME}")))?;
        let (kind, id) = rest
            .split_once('/')
            .ok_or_else(|| AddressError(format!("`{text}` has no id")))?;
        let kind = Kind::parse(kind)
            .ok_or_else(|| AddressError(format!("`{kind}` is not a kind of item")))?;
        let valid = !id.is_empty()
            && id
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
        if !valid {
            return Err(AddressError(format!("`{id}` is not an item id")));
        }
        Ok(Self::new(kind, id))
    }
}
