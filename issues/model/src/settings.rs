use serde::{Deserialize, Serialize};

/// How this computer keeps code. A leading `~` is the home folder.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    /// Where each repository is cloned once.
    pub clone_dir: String,
    /// Keep the clone bare instead of with a checkout of its main branch.
    pub bare: bool,
    /// Where workspaces are made, as `<folder>/<project>/<workspace>`.
    pub workspace_dir: String,
    /// The branch of a workspace's worktrees; `{workspace}` is its name.
    pub branch: String,
    /// Fetch before creating a workspace.
    pub fetch_first: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            clone_dir: "~/.mi/repos".to_owned(),
            bare: false,
            workspace_dir: "~/.mi/workspaces".to_owned(),
            branch: "mi/{workspace}".to_owned(),
            fetch_first: true,
        }
    }
}
