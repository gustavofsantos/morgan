//! Where the daemon keeps its socket, lock and database.
//!
//! `MORGAN_HOME` puts everything in one folder; `MORGAN_DATA_DIR` moves only the database. Otherwise, on macOS everything is in `~/.morgan`; on
//! Linux the socket and lock are in `$XDG_RUNTIME_DIR/morgan` (or `~/.morgan`) and the database in
//! `$XDG_DATA_HOME/morgan` (or `~/.local/share/morgan`). Socket paths stay short: macOS caps them
//! at 104 bytes.

use std::path::{Path, PathBuf};

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RuntimePaths {
    /// Socket, lock and log.
    pub dir: PathBuf,
    /// The database.
    pub data: PathBuf,
}

impl RuntimePaths {
    /// Everything in one folder.
    pub fn new(dir: impl Into<PathBuf>) -> Self {
        let dir = dir.into();
        Self {
            data: dir.clone(),
            dir,
        }
    }

    /// Reads the environment through `var`, so callers and tests choose where it comes from.
    pub fn from_env(var: impl Fn(&str) -> Option<String>) -> Option<Self> {
        let set = |name: &str| var(name).filter(|value| !value.is_empty());
        let mut paths = Self::platform(&set)?;
        if let Some(data) = set("MORGAN_DATA_DIR") {
            paths.data = PathBuf::from(data);
        }
        Some(paths)
    }

    fn platform(set: &impl Fn(&str) -> Option<String>) -> Option<Self> {
        if let Some(home) = set("MORGAN_HOME") {
            return Some(Self::new(home));
        }
        let home = PathBuf::from(set("HOME")?);
        if !cfg!(target_os = "linux") {
            return Some(Self::new(home.join(".morgan")));
        }
        let dir = set("XDG_RUNTIME_DIR")
            .map(|runtime| Path::new(&runtime).join("morgan"))
            .unwrap_or_else(|| home.join(".morgan"));
        let data = set("XDG_DATA_HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|| home.join(".local/share"))
            .join("morgan");
        Some(Self { dir, data })
    }

    /// From the process environment.
    pub fn current() -> Option<Self> {
        Self::from_env(|name| std::env::var(name).ok())
    }

    pub fn socket(&self) -> PathBuf {
        self.dir.join("morgan.sock")
    }

    pub fn lock(&self) -> PathBuf {
        self.dir.join("daemon.lock")
    }

    pub fn log(&self) -> PathBuf {
        self.dir.join("daemon.log")
    }

    /// The one workspace a local install has.
    pub fn database(&self) -> PathBuf {
        self.data.join("main.sqlite")
    }
}
