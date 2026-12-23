//! Git, as this computer's user has it set up.

use std::path::Path;
use std::process::{Command, Stdio};

/// Runs git in `dir` and gives what it printed, or what it complained of.
pub(crate) fn git(dir: &Path, args: &[&str]) -> Result<String, String> {
    let output = Command::new("git")
        .args(args)
        .current_dir(dir)
        .env("GIT_TERMINAL_PROMPT", "0")
        .stdin(Stdio::null())
        .output()
        .map_err(|error| format!("cannot run git: {error}"))?;
    if output.status.success() {
        return Ok(String::from_utf8_lossy(&output.stdout).trim().to_owned());
    }
    let complaint = String::from_utf8_lossy(&output.stderr);
    Err(format!(
        "git {} failed: {}",
        args.first().copied().unwrap_or_default(),
        complaint.trim()
    ))
}
