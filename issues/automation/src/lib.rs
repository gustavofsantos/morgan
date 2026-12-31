//! Automations: the YAML files that describe them, read and checked against the boards there are.

mod answer;
mod check;
mod folder;
mod parse;
mod references;

pub use answer::answer;
pub use check::problems;
pub use folder::FOLDER;
pub use parse::{parse, write};
