//! The arguments of `mi doc`.

use std::path::PathBuf;

use clap::Subcommand;
use morgan_issues_model::DocumentId;

use crate::args::Right;

/// An issue's key written in a document ties the two. Any token may write documents.
#[derive(Debug, Subcommand)]
pub enum DocCommand {
    /// Every document, or those associated with a project.
    List {
        /// A project's id, from `mi project list`.
        #[arg(long)]
        project: Option<String>,
    },
    /// A document's text and the issues it names.
    Show { id: DocumentId },
    /// Start a document.
    Create {
        #[arg(long)]
        title: String,
        /// A Markdown file with the text.
        #[arg(long)]
        file: Option<PathBuf>,
        /// A project's id. Repeat it for each one.
        #[arg(long = "project")]
        projects: Vec<String>,
        #[command(flatten)]
        right: Right,
    },
    /// Replace a document's text with a Markdown file. Read it first: nothing is merged.
    Write {
        id: DocumentId,
        file: PathBuf,
        #[command(flatten)]
        right: Right,
    },
}
