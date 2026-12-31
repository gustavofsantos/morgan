//! The `mi` command line: its arguments, and how replies are written.

mod args;
mod automation_args;
mod render;
mod render_automation;
mod render_whiteboard;
mod render_workspace;
mod request;
mod run;
mod timeout;
mod wait;
mod whiteboard_args;
mod whiteboard_request;
mod workspace_args;

pub use args::Cli;
pub use run::run;
