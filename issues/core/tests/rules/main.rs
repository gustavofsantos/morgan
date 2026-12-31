//! The rules, asked through [`morgan_issues_core::Core`] over a database in memory.
#![expect(
    clippy::panic,
    clippy::unwrap_used,
    reason = "test helpers fail by panicking"
)]

mod archive;
mod boards;
mod code;
mod fixed;
mod issues;
mod projects;
mod relations;
mod support;
mod tokens;
mod whiteboards;
mod workspaces;
