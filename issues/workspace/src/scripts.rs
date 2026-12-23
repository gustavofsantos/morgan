//! A project's commands, run at the root of a workspace in the person's login shell.

use std::fs::{self, File};
use std::process::{Command, Stdio};

use morgan_issues_model::Workspace;

use crate::paths::expand;

/// Runs `command` for the workspace, if there is one. Its output goes to `.mi/<step>.log`.
pub(crate) fn run(workspace: &Workspace, step: &str, command: &str) -> Result<(), String> {
    if command.is_empty() {
        return Ok(());
    }
    let root = expand(&workspace.path);
    let logs = root.join(".mi");
    let log = logs.join(format!("{step}.log"));
    let said = |error| format!("{}: {error}", log.display());
    fs::create_dir_all(&logs).map_err(said)?;
    let out = File::create(&log).map_err(said)?;
    let errors = out.try_clone().map_err(said)?;
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/sh".to_owned());
    let issue = workspace.issue.map(|key| key.to_string());
    let status = Command::new(shell)
        .args(["-l", "-c", command])
        .current_dir(&root)
        .env("MI_WORKSPACE", &workspace.name)
        .env("MI_WORKSPACE_DIR", &root)
        .env("MI_ISSUE", issue.unwrap_or_default())
        .env("MI_PORT_BASE", workspace.port_base.to_string())
        .stdin(Stdio::null())
        .stdout(out)
        .stderr(errors)
        .status()
        .map_err(|error| format!("cannot run `{command}`: {error}"))?;
    if status.success() {
        return Ok(());
    }
    Err(format!("`{command}` failed: see {}", log.display()))
}
