//! Automations read from YAML, checked, listed and run.
#![expect(
    clippy::panic,
    clippy::unwrap_used,
    reason = "test helpers fail by panicking"
)]

mod asking;
mod checking;
mod editing;
mod files;
mod limits;
mod rights;
mod running;
mod runs;
mod saving;
mod support;
mod tracker;
mod triggers;
