//! The approval gate for Claude Code that Morgan hands out: a settings file with a `PreToolUse` hook
//! that turns a write outside Morgan into a parked request (`morgan request park --hook claude`) and
//! denies the call. An agent's command opts in with `--settings "$MORGAN_GATE_CLAUDE"`. The file is
//! written once; the person may edit its matcher, and Morgan never writes over it.

use std::io;
use std::path::{Path, PathBuf};

/// MCP tools, other than Morgan's own, whose name starts with a writing verb or has one after a
/// separator: `addCommentToJiraIssue`, `jira_add_comment`, `transitionJiraIssue`. Reads pass.
pub const MATCHER: &str = "^mcp__(?!morgan__).+__(.*[_.-])?(add|create|update|edit|delete|remove|transition|comment|post|send|write|assign|close|resolve|merge|publish)";

/// Where the Claude Code gate lives, in Morgan's data folder.
pub fn claude_gate(data: &Path) -> PathBuf {
    data.join("gates").join("claude.json")
}

/// Writes the gate unless it is there already. `morgan` is the binary the hook calls.
pub fn install(data: &Path, morgan: &Path) -> io::Result<PathBuf> {
    let file = claude_gate(data);
    if file.exists() {
        return Ok(file);
    }
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let quoted = format!("'{}'", morgan.display().to_string().replace('\'', "'\\''"));
    let settings = serde_json::json!({
        "hooks": {
            "PreToolUse": [{
                "matcher": MATCHER,
                "hooks": [{"type": "command", "command": format!("{quoted} request park --hook claude")}]
            }]
        }
    });
    let text = serde_json::to_string_pretty(&settings).map_err(io::Error::other)?;
    std::fs::write(&file, format!("{text}\n"))?;
    Ok(file)
}
