use std::fmt;
use std::str::FromStr;

use serde::{Deserialize, Serialize};

/// What every issue key starts with.
pub const KEY_PREFIX: &str = "MOR";

/// An issue's key, such as `MOR-28`. Numbers are unique across boards and never reused.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(into = "String", try_from = "String")]
pub struct IssueKey(pub u32);

impl fmt::Display for IssueKey {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "{KEY_PREFIX}-{}", self.0)
    }
}

impl FromStr for IssueKey {
    type Err = String;

    /// Takes `MOR-28`, `mor-28` or the address `mi://issue/MOR-28`.
    fn from_str(text: &str) -> Result<Self, Self::Err> {
        let bare = text.strip_prefix("mi://issue/").unwrap_or(text);
        bare.split_once('-')
            .filter(|(prefix, _)| prefix.eq_ignore_ascii_case(KEY_PREFIX))
            .and_then(|(_, number)| number.parse().ok())
            .map(Self)
            .ok_or_else(|| format!("`{text}` is not an issue key such as {KEY_PREFIX}-1"))
    }
}

impl From<IssueKey> for String {
    fn from(key: IssueKey) -> Self {
        key.to_string()
    }
}

impl TryFrom<String> for IssueKey {
    type Error = String;

    fn try_from(text: String) -> Result<Self, Self::Error> {
        text.parse()
    }
}

/// What a token is asked for: a board, one issue (and so its board) or a whiteboard.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Target {
    Board(String),
    Issue(IssueKey),
    Whiteboard(String),
}

impl FromStr for Target {
    type Err = String;

    fn from_str(text: &str) -> Result<Self, Self::Err> {
        if let Some(board) = text.strip_prefix("mi://board/") {
            return Ok(Self::Board(board.to_owned()));
        }
        if let Some(whiteboard) = text.strip_prefix("mi://whiteboard/") {
            return Ok(Self::Whiteboard(whiteboard.to_owned()));
        }
        Ok(text
            .parse()
            .map_or_else(|_| Self::Board(text.to_owned()), Self::Issue))
    }
}
