use serde::{Deserialize, Serialize};

use crate::{ColumnMark, IssueKey};

/// A way two issues are tied, read from either side: `depends on` one way, `blocks` the other.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct RelationType {
    pub id: String,
    pub name: String,
    /// The word for the other side. The same as `id` when both sides read alike.
    pub inverse_id: String,
    pub inverse: String,
    /// Whether the side that reads `name` is a subtask of the other.
    #[serde(default)]
    pub nests: bool,
}

/// One tie between two issues, kept once: `source` is the side that reads `name`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Relation {
    pub kind: String,
    pub source: IssueKey,
    pub target: IssueKey,
}

/// A tie as one of its two issues sees it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct RelationView {
    /// The word that names it from this side, as `mi` takes it.
    pub id: String,
    pub name: String,
    pub other: IssueKey,
    pub title: String,
    pub column: String,
    /// The column's sign.
    pub mark: ColumnMark,
    /// Whether the other issue is a subtask of this one.
    #[serde(default)]
    pub child: bool,
    /// Whether the other issue is set aside.
    #[serde(default)]
    pub archived: bool,
}
