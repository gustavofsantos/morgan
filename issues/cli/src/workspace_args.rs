use clap::Subcommand;
use morgan_issues_model::IssueKey;

use crate::args::Right;

#[derive(Debug, Subcommand)]
pub enum WorkspaceCommand {
    /// Every workspace, its folder and its branches.
    List,
    /// A workspace and what is in it that is not pushed yet.
    Show { name: String },
    /// A folder with a worktree of each repository of the issue's project, to work in.
    New {
        #[arg(long)]
        issue: IssueKey,
        /// The issue's key when left out.
        #[arg(long)]
        name: Option<String>,
        /// A project's id, when it is not the issue's.
        #[arg(long)]
        project: Option<String>,
        #[command(flatten)]
        right: Right,
    },
    /// Start the environment with the project's command.
    Up {
        name: String,
        #[command(flatten)]
        right: Right,
    },
    /// Stop the environment.
    Down {
        name: String,
        #[command(flatten)]
        right: Right,
    },
    /// Delete the folder. Refused while anything is not committed and pushed.
    Remove {
        name: String,
        #[command(flatten)]
        right: Right,
    },
}
