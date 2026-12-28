use std::env;
use std::path::PathBuf;

/// Set it to use another data folder.
pub const DATA_DIR_VAR: &str = "MORGAN_ISSUES_HOME";

/// Where Morgan Issues keeps its data: apart from Morgan 0.3.x.
/// PROTOTYPE: this branch keeps its own folder, so trying it never touches the real data. `None` without a home folder.
#[must_use]
pub fn data_dir() -> Option<PathBuf> {
    if let Some(dir) = env::var_os(DATA_DIR_VAR).filter(|value| !value.is_empty()) {
        return Some(dir.into());
    }
    let home = PathBuf::from(env::var_os("HOME")?);
    if cfg!(target_os = "macos") {
        return Some(home.join("Library/Application Support/Morgan Issues Prototype"));
    }
    let base = env::var_os("XDG_DATA_HOME")
        .map(PathBuf::from)
        .filter(|path| path.is_absolute());
    Some(
        base.unwrap_or_else(|| home.join(".local/share"))
            .join("morgan-issues-prototype"),
    )
}
