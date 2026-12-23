use serde::{Deserialize, Serialize};

use crate::IssueKey;

/// A folder with a worktree of each repository of a project, for one piece of work.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Workspace {
    pub name: String,
    pub project: String,
    pub issue: Option<IssueKey>,
    pub path: String,
    /// The first of 100 ports set aside for its environment.
    pub port_base: u16,
    /// Whether `up` ran and `down` has not since.
    pub running: bool,
    pub worktrees: Vec<Worktree>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Worktree {
    pub repo: String,
    pub branch: String,
    pub path: String,
}

/// What can be done with workspaces. The daemon carries it out: it runs git and the scripts.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WorkspaceOp {
    Create {
        /// May be left out when the issue says it.
        project: Option<String>,
        issue: Option<IssueKey>,
        /// The issue's key in lower case when left out.
        name: Option<String>,
    },
    Start(String),
    Stop(String),
    /// Refused while anything in it is not committed and pushed.
    Remove(String),
    /// The workspace and what would be lost with it. Reads only.
    Show(String),
}

/// A workspace after something was done with it, or as it is now.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct WorkspaceReport {
    pub message: String,
    pub workspace: Workspace,
    /// What is only on this computer, a line per repository.
    pub changes: Vec<String>,
}
