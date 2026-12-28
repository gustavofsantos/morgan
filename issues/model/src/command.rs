//! What can be asked of the tracker.

use serde::{Deserialize, Serialize};

use crate::ColumnMark;
use crate::{
    DocumentId, IssueKey, Priority, ProjectColor, ProjectSetup, Settings, Target, WorkspaceOp,
};

/// One request to the daemon.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Command {
    Read(Read),
    Write(Auth, Write),
    Workspace(Auth, WorkspaceOp),
    RequestToken {
        name: String,
        target: Target,
    },
    ReleaseToken(String),
    /// Ends the daemon.
    Stop,
}

/// Reading needs no token.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Read {
    Boards,
    Board(String),
    Issue(IssueKey),
    /// Issues whose key, title, description or comments hold the text.
    Search(String),
    /// The issues set aside.
    Archived,
    RelationTypes,
    Projects,
    Settings,
    Workspaces,
    /// Every document, or those associated with a project.
    Documents(Option<String>),
    Document(DocumentId),
}

/// With what right a write is made.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Auth {
    /// The person the tracker belongs to.
    Owner,
    Token(String),
    Nothing,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Write {
    CreateIssue(IssueDraft),
    MoveIssue {
        issue: IssueKey,
        /// Another board to go to; the column is one of its own.
        board: Option<String>,
        column: String,
        comment: Option<NewComment>,
    },
    Comment {
        issue: IssueKey,
        comment: NewComment,
    },
    EditIssue {
        issue: IssueKey,
        patch: IssuePatch,
    },
    /// Takes an issue off its board and the lists, or brings it back.
    ArchiveIssue {
        issue: IssueKey,
        archived: bool,
    },
    /// Removes an issue for good, with what was said on it. Only the owner does.
    DeleteIssue(IssueKey),
    /// Ties two issues. `relation` is either side's word of a type.
    Relate {
        issue: IssueKey,
        relation: String,
        other: IssueKey,
    },
    Unrelate {
        issue: IssueKey,
        relation: String,
        other: IssueKey,
    },
    /// Only the owner changes the types of relation.
    AddRelationType {
        name: String,
        /// How the other side reads; empty when both read alike.
        inverse: String,
    },
    /// The word `mi` takes stays; only how it reads changes.
    RenameRelationType {
        id: String,
        name: String,
        inverse: String,
    },
    /// The relations of the type go with it.
    RemoveRelationType(String),
    /// Only the owner changes projects.
    CreateProject {
        name: String,
        color: ProjectColor,
    },
    EditProject {
        project: String,
        name: Option<String>,
        color: Option<ProjectColor>,
    },
    /// Its issues stay, without a project.
    RemoveProject(String),
    /// Its repositories and scripts, replaced as a whole.
    ConfigureProject {
        project: String,
        setup: ProjectSetup,
    },
    SaveSettings(Settings),
    Document(DocumentWrite),
    /// Only the owner changes boards and columns.
    CreateBoard {
        name: String,
        patch: BoardPatch,
    },
    EditBoard {
        board: String,
        patch: BoardPatch,
    },
    RemoveBoard {
        board: String,
        /// The board its issues go to; needed when it has any.
        move_to: Option<String>,
    },
    AddColumn {
        board: String,
        name: String,
        patch: ColumnPatch,
    },
    EditColumn {
        board: String,
        column: String,
        patch: ColumnPatch,
    },
    RemoveColumn {
        board: String,
        column: String,
        /// Where its issues go; needed when it has any.
        move_to: Option<String>,
    },
}

/// What changes a document.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DocumentWrite {
    /// The reply's text is the new document's id.
    Create {
        title: String,
        body: String,
        projects: Vec<String>,
    },
    /// The fields to change; the others stay.
    Edit {
        document: DocumentId,
        title: Option<String>,
        body: Option<String>,
        projects: Option<Vec<String>>,
    },
    /// Only the owner deletes documents. The issues it names stay.
    Delete(DocumentId),
    /// Files an issue for a passage of a document, writing its key at `at` in the body given.
    IssueFromPassage {
        document: DocumentId,
        /// The board it goes to; the first one when left out.
        board: Option<String>,
        title: String,
        body: String,
        /// A byte offset of `body`, where the passage ends.
        at: usize,
    },
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct IssueDraft {
    /// May be left out when there is only one board.
    pub board: Option<String>,
    pub title: String,
    pub description: String,
    pub priority: Priority,
    pub project: Option<String>,
    /// The issue this one is a subtask of: it starts on that board and in that project.
    #[serde(default)]
    pub parent: Option<IssueKey>,
}

/// What someone says on an issue.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct NewComment {
    /// Markdown.
    pub body: String,
    /// Ready replies to a question in it: the owner picks one with a click.
    pub answers: Vec<String>,
}

/// The fields to change; the others stay.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct IssuePatch {
    pub title: Option<String>,
    pub description: Option<String>,
    pub priority: Option<Priority>,
    /// A project's id, or empty for none.
    pub project: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct BoardPatch {
    pub name: Option<String>,
    pub purpose: Option<String>,
    pub create_when: Option<String>,
    /// Another column to mean finished.
    pub done: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ColumnPatch {
    pub name: Option<String>,
    pub purpose: Option<String>,
    pub enter_when: Option<String>,
    pub leave_when: Option<String>,
    pub requires_comment: Option<bool>,
    pub agents_can_move_here: Option<bool>,
    pub mark: Option<ColumnMark>,
    /// Its place from the left, from 0.
    pub position: Option<usize>,
}
