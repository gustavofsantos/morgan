//! How a local app talks to its daemon: JSON lines over a Unix socket, a version check on connect,
//! and a daemon started on demand. It knows nothing of what is said.

mod client;
mod error;
mod frame;
mod server;

pub use client::{Channel, Spawn, connect};
pub use error::IpcError;
pub use server::{Handled, serve};

use std::path::{Path, PathBuf};

/// Where the daemon of a data folder listens.
#[must_use]
pub fn socket_path(dir: &Path) -> PathBuf {
    dir.join("daemon.sock")
}
