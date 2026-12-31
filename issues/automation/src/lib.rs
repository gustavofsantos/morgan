//! Automations: the YAML files that describe them, checked against the boards there are and run.

mod actions;
mod answer;
mod approval;
mod ask;
mod check;
mod comments;
mod control;
mod cut;
mod describe;
mod desk;
mod engine;
mod folder;
mod halt;
mod history;
mod names;
mod parse;
mod process;
mod programs;
mod prompt;
mod record;
mod references;
mod refusal;
mod remove;
mod runner;
mod save;
mod tracker;
mod triggers;
mod values;

pub use check::problems;
pub use folder::FOLDER;
pub use parse::{parse, write};
pub use programs::Programs;
pub use runner::Runner;
pub use tracker::{Refusal, Tracker};
