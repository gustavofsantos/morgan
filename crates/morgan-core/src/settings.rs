//! User settings: one TOML file that people edit by hand and that the app and
//! `morgan mcp` both read and write. It lives apart from the SQLite store on purpose:
//! hand editing is the point, and settings are not CRDT data (a change is not undoable).
//!
//! Path: `$MORGAN_CONFIG`, else `$XDG_CONFIG_HOME/morgan/config.toml`, else
//! `~/.config/morgan/config.toml`, on Linux and macOS alike.

use std::ffi::OsString;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Deserializer, Serialize};

/// Points at a config file; tests and isolated instances use it so they never touch `~/.config`.
pub const CONFIG_ENV: &str = "MORGAN_CONFIG";
const CONFIG_DIR_NAME: &str = "morgan";
const CONFIG_FILE_NAME: &str = "config.toml";

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    /// Where `morgan.sqlite3` lives: absolute, or starting with `~/`. Read at startup.
    pub data_dir: Option<String>,
    pub canvas: Canvas,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Canvas {
    /// Show the board's dot grid.
    pub grid: bool,
}

impl Default for Canvas {
    fn default() -> Self {
        Self { grid: true }
    }
}

/// A partial change. A missing field stays as it is; `data_dir: null` removes the key.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct SettingsUpdate {
    #[serde(default, deserialize_with = "present")]
    pub data_dir: Option<Option<String>>,
    #[serde(default)]
    pub canvas_grid: Option<bool>,
}

/// Tells "absent" (outer `None`) from "null" (`Some(None)`).
fn present<'de, D: Deserializer<'de>, T: Deserialize<'de>>(d: D) -> Result<Option<T>, D::Error> {
    T::deserialize(d).map(Some)
}

/// What the process environment says, captured once so the rules stay pure and testable.
#[derive(Debug, Clone, Default)]
pub struct Env {
    pub config: Option<OsString>,
    pub xdg_config_home: Option<OsString>,
    pub home: Option<PathBuf>,
    pub data_dir: Option<OsString>,
    pub platform_data_dir: Option<PathBuf>,
}

impl Env {
    pub fn from_process() -> Self {
        Self {
            config: std::env::var_os(CONFIG_ENV),
            xdg_config_home: std::env::var_os("XDG_CONFIG_HOME"),
            home: dirs::home_dir(),
            data_dir: std::env::var_os(crate::DATA_DIR_ENV),
            platform_data_dir: dirs::data_dir(),
        }
    }
}

#[derive(Debug, thiserror::Error)]
pub enum SettingsError {
    #[error("no config location: set {CONFIG_ENV} or HOME")]
    NoConfigPath,
    #[error("{path} is invalid; fix it by hand before saving from Morgan: {message}")]
    Invalid { path: PathBuf, message: String },
    #[error("cannot read {path}: {source}")]
    Read {
        path: PathBuf,
        source: std::io::Error,
    },
    #[error("data_dir must be an absolute path or start with ~/ (got {0:?})")]
    BadDataDir(String),
    #[error("cannot write {path}: {source}")]
    Write {
        path: PathBuf,
        source: std::io::Error,
    },
}

pub fn config_path(env: &Env) -> Result<PathBuf, SettingsError> {
    if let Some(custom) = env.config.as_ref().filter(|v| !v.is_empty()) {
        return Ok(PathBuf::from(custom));
    }
    // The XDG spec says a relative XDG_CONFIG_HOME is invalid and must be ignored.
    let xdg = env
        .xdg_config_home
        .as_ref()
        .map(PathBuf::from)
        .filter(|p| p.is_absolute());
    let base = match xdg {
        Some(dir) => dir,
        None => env
            .home
            .as_ref()
            .ok_or(SettingsError::NoConfigPath)?
            .join(".config"),
    };
    Ok(base.join(CONFIG_DIR_NAME).join(CONFIG_FILE_NAME))
}

/// Settings as read from disk. `error` is set when the file exists but cannot be used;
/// `settings` are then the defaults and saving is refused.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Loaded {
    pub settings: Settings,
    pub error: Option<String>,
}

pub fn load(path: &Path) -> Loaded {
    match read(path) {
        Ok(text) => match parse(&text) {
            Ok(settings) => Loaded {
                settings,
                error: None,
            },
            Err(message) => Loaded {
                settings: Settings::default(),
                error: Some(message),
            },
        },
        Err(error) => Loaded {
            settings: Settings::default(),
            error: Some(format!("cannot read {}: {error}", path.display())),
        },
    }
}

/// The file text; a missing file reads as empty (all defaults).
fn read(path: &Path) -> std::io::Result<String> {
    match std::fs::read_to_string(path) {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(String::new()),
        other => other,
    }
}

fn parse(text: &str) -> Result<Settings, String> {
    let settings: Settings = toml::from_str(text).map_err(|e| e.to_string().trim().to_owned())?;
    if let Some(raw) = &settings.data_dir {
        check_data_dir(raw).map_err(|e| e.to_string())?;
    }
    Ok(settings)
}

fn check_data_dir(raw: &str) -> Result<(), SettingsError> {
    if raw.starts_with("~/") || Path::new(raw).is_absolute() {
        Ok(())
    } else {
        Err(SettingsError::BadDataDir(raw.to_owned()))
    }
}

/// Applies `update` to the file, keeping comments, key order and unknown keys.
/// Refuses when the current file is invalid so a hand edit is never overwritten.
pub fn update(path: &Path, update: &SettingsUpdate) -> Result<Settings, SettingsError> {
    let text = read(path).map_err(|source| SettingsError::Read {
        path: path.to_owned(),
        source,
    })?;
    let invalid = |message: String| SettingsError::Invalid {
        path: path.to_owned(),
        message,
    };
    parse(&text).map_err(invalid)?;
    let mut doc: toml_edit::DocumentMut = text.parse().map_err(|e| invalid(format!("{e}")))?;
    match &update.data_dir {
        Some(Some(raw)) => {
            check_data_dir(raw)?;
            doc["data_dir"] = toml_edit::value(raw.as_str());
        }
        Some(None) => {
            doc.remove("data_dir");
        }
        None => {}
    }
    if let Some(grid) = update.canvas_grid {
        if !doc.contains_table("canvas") {
            doc["canvas"] = toml_edit::table();
        }
        doc["canvas"]["grid"] = toml_edit::value(grid);
    }
    let text = doc.to_string();
    let settings = parse(&text).map_err(invalid)?;
    write_atomically(path, &text)?;
    Ok(settings)
}

/// Writes a sibling temp file, then renames it over the target, so a reader never sees half a file.
fn write_atomically(path: &Path, text: &str) -> Result<(), SettingsError> {
    let failed = |source| SettingsError::Write {
        path: path.to_owned(),
        source,
    };
    let dir = path.parent().unwrap_or(Path::new("."));
    std::fs::create_dir_all(dir).map_err(failed)?;
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    let temp = dir.join(format!(".{name}.{}.tmp", std::process::id()));
    std::fs::write(&temp, text).map_err(failed)?;
    std::fs::rename(&temp, path).map_err(|error| {
        let _ = std::fs::remove_file(&temp);
        failed(error)
    })
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum DataDirSource {
    /// `MORGAN_DATA_DIR` is set; it beats the config file.
    Env,
    Config,
    Default,
}

/// Which data folder a process started now would use: env, then config, then platform default.
pub fn resolve_data_dir(
    env: &Env,
    settings: &Settings,
) -> Result<(PathBuf, DataDirSource), crate::Error> {
    if let Some(custom) = env.data_dir.as_ref().filter(|v| !v.is_empty()) {
        return Ok((PathBuf::from(custom), DataDirSource::Env));
    }
    if let Some(dir) = settings
        .data_dir
        .as_deref()
        .and_then(|raw| expand_home(raw, env.home.as_deref()))
    {
        return Ok((dir, DataDirSource::Config));
    }
    let base = env
        .platform_data_dir
        .as_ref()
        .ok_or(crate::Error::NoDataDir)?;
    Ok((base.join(crate::APP_DIR_NAME), DataDirSource::Default))
}

fn expand_home(raw: &str, home: Option<&Path>) -> Option<PathBuf> {
    match raw.strip_prefix("~/") {
        Some(rest) => home.map(|h| h.join(rest)),
        None => Some(PathBuf::from(raw)).filter(|p| p.is_absolute()),
    }
}

/// Changes whenever the file is edited, replaced or removed (modified time and size).
/// Cheap to compare, so a poller can skip reading the file when nothing moved.
pub fn revision(path: &Path) -> String {
    match std::fs::metadata(path) {
        Ok(meta) => {
            let nanos = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map_or(0, |d| d.as_nanos());
            format!("{nanos}-{}", meta.len())
        }
        Err(_) => "absent".to_owned(),
    }
}

/// Everything a settings screen or `settings_read` shows.
#[derive(Debug, Clone, Serialize)]
pub struct SettingsView {
    pub path: PathBuf,
    pub settings: Settings,
    /// Set when the file cannot be used; the values shown are then the defaults.
    pub error: Option<String>,
    pub data_dir: DataDirView,
}

#[derive(Debug, Clone, Serialize)]
pub struct DataDirView {
    /// The folder this process has open.
    pub active: PathBuf,
    /// The folder Morgan opens at next start.
    pub next: PathBuf,
    pub source: DataDirSource,
    pub restart_required: bool,
    /// Whether `next` already holds a store. Changing `data_dir` never moves data.
    pub store_exists_at_next: bool,
}

pub fn view(env: &Env, active_data_dir: &Path) -> Result<SettingsView, SettingsError> {
    let path = config_path(env)?;
    let Loaded { settings, error } = load(&path);
    let (next, source) = resolve_data_dir(env, &settings)
        .unwrap_or_else(|_| (active_data_dir.to_owned(), DataDirSource::Default));
    Ok(SettingsView {
        data_dir: DataDirView {
            restart_required: next != active_data_dir,
            store_exists_at_next: next.join(crate::STORE_FILE_NAME).exists(),
            active: active_data_dir.to_owned(),
            next,
            source,
        },
        path,
        settings,
        error,
    })
}

#[cfg(test)]
#[path = "settings_tests.rs"]
mod tests;
