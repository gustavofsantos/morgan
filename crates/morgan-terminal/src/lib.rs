//! Terminals hosted by the app process (#181). A terminal is a PTY running the person's login
//! shell in a folder, and a `vt100` model of its screen fed every chunk as it arrives. The process
//! keeps running while no view is attached; a view attaches with the model's `state_formatted()`
//! and then gets every later chunk in order.
//!
//! This crate is linked by the desktop app only: `morgan mcp` never hosts terminals, and agents
//! never use or read one (#180). Findings: `docs/spikes/terminal-component.md`.
//!
//! Unix only (Linux and macOS), like the app.

mod host;
mod process;
mod spawn;
mod stop;
mod terminal;

use std::path::PathBuf;

pub use host::Terminals;
pub use spawn::shell_path;
pub use stop::{GRACE, StopReport};
pub use terminal::{Attachment, Event, Exit, Foreground, MAX_UNACKED, Terminal};

/// Lines of scrollback the model keeps by default.
pub const SCROLLBACK: usize = 10_000;

/// The plain text a saved screen (`state_formatted()` bytes) shows at `size`: what the canvas
/// preview paints for a terminal that has ended.
pub fn plain_text(formatted: &[u8], size: Size) -> String {
    use std::num::NonZeroU16;
    let cell = |count: u16| NonZeroU16::new(count).unwrap_or(NonZeroU16::MIN);
    let mut parser = vt100::Parser::new(cell(size.rows), cell(size.cols), 0);
    parser.process(formatted);
    parser.screen().contents()
}

/// A terminal grid in cells.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Size {
    pub cols: u16,
    pub rows: u16,
}

/// What runs in the PTY. The app only ever starts [`Program::Shell`]; the webview never chooses a
/// program (#183). [`Program::Command`] is for the core's own uses (tests, the shell tool #122).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Program {
    /// `$SHELL -l -i`, else `/bin/bash`, else `/bin/sh`.
    Shell,
    Command {
        program: String,
        args: Vec<String>,
    },
}

/// How to open a terminal.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Options {
    pub folder: PathBuf,
    pub size: Size,
    pub program: Program,
    pub scrollback: usize,
}

impl Options {
    /// The person's shell in `folder`, with the default scrollback.
    pub fn shell(folder: impl Into<PathBuf>, size: Size) -> Self {
        Self {
            folder: folder.into(),
            size,
            program: Program::Shell,
            scrollback: SCROLLBACK,
        }
    }
}

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("the folder {0} does not exist or is not a folder")]
    Folder(PathBuf),
    #[error("a terminal needs at least one column and one row, got {cols}×{rows}")]
    Size { cols: u16, rows: u16 },
    #[error("could not start the terminal: {0}")]
    Pty(String),
    #[error("the terminal has exited")]
    Exited,
    #[error("no terminal {0}")]
    Missing(String),
    #[error("a terminal {0} is already running")]
    Running(String),
    #[error(transparent)]
    Io(#[from] std::io::Error),
}

pub type Result<T, E = Error> = std::result::Result<T, E>;

#[cfg(test)]
mod process_tests;
#[cfg(test)]
mod spawn_tests;
