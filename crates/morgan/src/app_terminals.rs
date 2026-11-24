//! Terminal rows for the board (#182): the folder a new terminal starts in, and creating the row
//! a `terminal` node points at. The node itself is an ordinary board record the UI writes, like a
//! session's. Starting the process is the view's job (#183).

use std::path::{Path, PathBuf};

use morgan_core::terminals::{NewTerminal, TerminalRow};
use serde::Serialize;

use super::{AppState, lock};

/// What "New terminal" offers before the person picks a folder.
#[derive(Debug, Serialize, PartialEq, Eq)]
pub(crate) struct TerminalDefaults {
    /// The folder of the last terminal, else the home folder.
    folder: String,
}

/// A terminal row as the board sees it. Field names stay snake_case, like the store's.
#[derive(Debug, Serialize)]
pub(crate) struct TerminalInfo {
    pub(crate) id: String,
    folder: String,
    title: String,
    pub(crate) cols: u16,
    pub(crate) rows: u16,
    pub(crate) state: &'static str,
    pub(crate) exit_code: Option<i64>,
}

impl From<TerminalRow> for TerminalInfo {
    fn from(row: TerminalRow) -> Self {
        Self {
            id: row.id,
            folder: row.folder,
            title: row.title,
            cols: row.cols,
            rows: row.rows,
            state: row.state.as_str(),
            exit_code: row.exit_code,
        }
    }
}

fn home() -> Option<PathBuf> {
    std::env::var_os("HOME")
        .filter(|home| !home.is_empty())
        .map(PathBuf::from)
}

/// `~` and `~/…` name the home folder, as in a shell.
pub(crate) fn expand_home(folder: &str, home: Option<&Path>) -> PathBuf {
    let folder = folder.trim();
    match (folder.strip_prefix('~'), home) {
        (Some(""), Some(home)) => home.to_owned(),
        (Some(rest), Some(home)) if rest.starts_with('/') => home.join(&rest[1..]),
        _ => PathBuf::from(folder),
    }
}

/// The folder a new terminal starts in: an existing absolute folder, `~` expanded.
pub(crate) fn terminal_folder(folder: &str, home: Option<&Path>) -> Result<PathBuf, String> {
    let path = expand_home(folder, home);
    if !path.is_absolute() {
        return Err(format!("{} is not a full path", path.display()));
    }
    if !path.is_dir() {
        return Err(format!(
            "{} is not a folder on this machine",
            path.display()
        ));
    }
    Ok(path)
}

impl AppState {
    pub(crate) fn terminal_defaults(&self) -> Result<TerminalDefaults, String> {
        let last = lock(self)?
            .store
            .last_terminal_folder()
            .map_err(|error| error.to_string())?;
        let folder = last
            .or_else(|| home().map(|home| home.to_string_lossy().into_owned()))
            .unwrap_or_else(|| "/".to_owned());
        Ok(TerminalDefaults { folder })
    }

    /// Creates a terminal row in `folder`, not started. The webview names only the folder and
    /// the grid: the shell is the person's own (`morgan-terminal`), never the webview's choice.
    pub(crate) fn create_terminal(
        &self,
        folder: String,
        cols: u16,
        rows: u16,
    ) -> Result<TerminalInfo, String> {
        let folder = terminal_folder(&folder, home().as_deref())?;
        let new = NewTerminal {
            folder: folder.to_string_lossy().into_owned(),
            shell: morgan_terminal::shell_path().to_string_lossy().into_owned(),
            cols,
            rows,
        };
        lock(self)?
            .store
            .create_terminal(&new)
            .map(TerminalInfo::from)
            .map_err(|error| error.to_string())
    }
}

#[cfg(test)]
#[path = "app_terminals_tests.rs"]
mod tests;
