//! The `mi` command line: its arguments, and how replies are written.

mod args;
mod doc_args;
mod doc_request;
mod render;
mod render_document;
mod render_workspace;
mod request;
mod run;
mod timeout;
mod wait;
mod workspace_args;

pub use args::Cli;
pub use run::run;
