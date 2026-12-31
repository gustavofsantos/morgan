//! The one process that owns a data folder. It holds the lock, the database and the tokens, and
//! carries out one command at a time.

mod clock;
mod error;
mod run;
mod seed;
mod tracker;
mod triggers;

pub use error::DaemonError;
pub use run::{IDLE, run};
