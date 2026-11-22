//! Settings tools the same config file the Settings page edits.

use std::path::{Path, PathBuf};

use morgan_core::Store;
use morgan_core::settings::{self, DataDirSource, SettingsError, SettingsUpdate};
use rmcp::schemars;
use serde::{Deserialize, Serialize};

use crate::registry::{Tool, ToolContext, ToolError};

#[derive(Deserialize, schemars::JsonSchema)]
pub(crate) struct SettingsUpdateArgs {
    /// Folder for `morgan.sqlite3`: an absolute path or one starting with `~/`.
    /// An empty string removes the key (back to the default). Applies after restart; data is never moved.
    data_dir: Option<String>,
    /// Show the board's dot grid. Applies live in the open app.
    canvas_grid: Option<bool>,
}

impl From<SettingsUpdateArgs> for SettingsUpdate {
    fn from(args: SettingsUpdateArgs) -> Self {
        Self {
            data_dir: args.data_dir.map(|raw| Some(raw).filter(|v| !v.is_empty())),
            canvas_grid: args.canvas_grid,
        }
    }
}

/// Settings as `settings_read` and `settings_update` report them.
#[derive(Serialize, schemars::JsonSchema)]
pub(crate) struct SettingsView {
    /// The config file. People may edit it by hand; the app picks changes up live.
    path: String,
    /// Set when the file cannot be used. Values are then defaults and updates are refused
    /// until the file is fixed by hand.
    error: Option<String>,
    /// `data_dir` as written in the file, if set.
    data_dir: Option<String>,
    canvas_grid: bool,
    storage: StorageView,
}

#[derive(Serialize, schemars::JsonSchema)]
pub(crate) struct StorageView {
    /// The data folder this process has open.
    active: String,
    /// The data folder Morgan opens at next start.
    next: String,
    /// What chose `next`: `env` (MORGAN_DATA_DIR), `config` or `default`.
    source: &'static str,
    /// True when `next` differs from `active`: restart the app and `morgan mcp` to switch.
    restart_required: bool,
    /// Whether `next` already holds a store. Changing data_dir never moves data.
    store_exists_at_next: bool,
}

impl From<settings::SettingsView> for SettingsView {
    fn from(view: settings::SettingsView) -> Self {
        let storage = view.data_dir;
        Self {
            path: view.path.display().to_string(),
            error: view.error,
            data_dir: view.settings.data_dir,
            canvas_grid: view.settings.canvas.grid,
            storage: StorageView {
                active: storage.active.display().to_string(),
                next: storage.next.display().to_string(),
                source: match storage.source {
                    DataDirSource::Env => "env",
                    DataDirSource::Config => "config",
                    DataDirSource::Default => "default",
                },
                restart_required: storage.restart_required,
                store_exists_at_next: storage.store_exists_at_next,
            },
        }
    }
}

pub(crate) fn register(tools: &mut Vec<Tool>) {
    tools.push(Tool::without_args(
        "settings.read",
        "Read Morgan's settings from its config file (~/.config/morgan/config.toml): values, the file path, any parse error, and where the data folder is now and after restart",
        settings_read,
    ));
    tools.push(Tool::new(
        "settings.update",
        "Change Morgan's settings. Omitted fields stay as they are. Keeps the file's comments and unknown keys. Refused while the file is invalid. The open app applies canvas settings live; data_dir applies after restart and never moves data",
        settings_update,
    ));
}

/// The data folder of the open store.
fn data_dir(store: &Store) -> Result<PathBuf, ToolError> {
    let status = store.status()?;
    Ok(status.path.parent().unwrap_or(&status.path).to_owned())
}

fn settings_read(cx: &mut ToolContext<'_>) -> Result<SettingsView, ToolError> {
    read(&data_dir(cx.store)?)
}

fn settings_update(
    cx: &mut ToolContext<'_>,
    args: SettingsUpdateArgs,
) -> Result<SettingsView, ToolError> {
    update(&data_dir(cx.store)?, args)
}

pub(crate) fn read(active_data_dir: &Path) -> Result<SettingsView, ToolError> {
    settings::view(&settings::Env::from_process(), active_data_dir)
        .map(SettingsView::from)
        .map_err(settings_error)
}

pub(crate) fn update(
    active_data_dir: &Path,
    args: SettingsUpdateArgs,
) -> Result<SettingsView, ToolError> {
    let env = settings::Env::from_process();
    let path = settings::config_path(&env).map_err(settings_error)?;
    settings::update(&path, &args.into()).map_err(settings_error)?;
    read(active_data_dir)
}

fn settings_error(error: SettingsError) -> ToolError {
    match error {
        SettingsError::Invalid { .. } | SettingsError::BadDataDir(_) => {
            ToolError::InvalidParams(error.to_string())
        }
        _ => ToolError::Internal(error.to_string()),
    }
}
