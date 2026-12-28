//! A text of the owner's: a plan, an initiative, an idea being shaped.

use std::fmt;
use std::str::FromStr;

use serde::{Deserialize, Serialize};

use crate::Card;

/// A document's number, such as `DOC-3`. Never reused.
#[derive(
    Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize,
)]
pub struct DocumentId(pub u32);

impl fmt::Display for DocumentId {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "DOC-{}", self.0)
    }
}

impl FromStr for DocumentId {
    type Err = String;

    /// Takes `DOC-3`, `doc-3` or the address `mi://document/DOC-3`.
    fn from_str(text: &str) -> Result<Self, Self::Err> {
        let bare = text.strip_prefix("mi://document/").unwrap_or(text);
        bare.split_once('-')
            .filter(|(prefix, _)| prefix.eq_ignore_ascii_case("DOC"))
            .and_then(|(_, number)| number.parse().ok())
            .map(Self)
            .ok_or_else(|| format!("`{text}` is not a document such as DOC-1"))
    }
}

/// A document. It belongs to no project and may be associated with several.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Document {
    /// Given by the store when the document is added.
    #[serde(default)]
    pub id: DocumentId,
    pub title: String,
    /// Markdown. An issue's key written in it ties the two.
    pub body: String,
    /// Projects' ids.
    #[serde(default)]
    pub projects: Vec<String>,
}

/// A document as a list shows it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct DocumentSummary {
    pub id: DocumentId,
    pub title: String,
    pub projects: Vec<String>,
}

/// A document with the issues its text names.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct DocumentView {
    pub document: Document,
    /// The issues named in the text, in the order they first appear.
    pub issues: Vec<NamedIssue>,
}

/// An issue a document names, with where it stands.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct NamedIssue {
    pub card: Card,
    /// The name a person knows its column by.
    pub column: String,
}
