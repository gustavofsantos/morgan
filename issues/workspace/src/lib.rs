//! Workspaces on this computer: [`Workspaces::run`] asks the rules in `core` what may be done, then
//! clones, adds worktrees and runs the project's scripts. The rules are only locked while asked.

mod create;
mod files;
mod git;
mod paths;
mod remove;
mod run;
mod scripts;
mod source;
mod state;

pub use run::Workspaces;
