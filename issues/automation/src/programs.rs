//! The programs a run starts, and how each is told what it may do.

use std::ffi::OsString;
use std::path::PathBuf;
use std::process::Command;
use std::sync::OnceLock;
use std::time::Duration;

use morgan_issues_model::{Access, AgentKind, AgentStep};

/// The tools that only read.
const READING: &str = "Read,Grep,Glob";

pub struct Programs {
    pub claude: PathBuf,
    pub cursor: PathBuf,
    /// The longest one may take.
    pub limit: Duration,
    path: OnceLock<Option<OsString>>,
}

impl Programs {
    /// `claude` and `cursor-agent` as the person's shell finds them, unless the variables
    /// `MORGAN_ISSUES_CLAUDE` and `MORGAN_ISSUES_CURSOR` name others.
    #[must_use]
    pub fn found() -> Self {
        let named = |variable, fallback| {
            std::env::var_os(variable).map_or_else(|| PathBuf::from(fallback), PathBuf::from)
        };
        Self::new(
            named("MORGAN_ISSUES_CLAUDE", "claude"),
            named("MORGAN_ISSUES_CURSOR", "cursor-agent"),
        )
    }

    #[must_use]
    pub const fn new(claude: PathBuf, cursor: PathBuf) -> Self {
        Self {
            claude,
            cursor,
            limit: Duration::from_mins(30),
            path: OnceLock::new(),
        }
    }

    /// The agent for a step, and what to write on its input.
    pub(crate) fn agent(&self, step: &AgentStep, prompt: String) -> (Command, String) {
        match step.by {
            AgentKind::Claude => {
                let mut command = self.command(&self.claude);
                command.args(["-p", "--output-format", "text", "--strict-mcp-config"]);
                command.args(claude_rights(step.access));
                (command, prompt)
            }
            AgentKind::Cursor => {
                let mut command = self.command(&self.cursor);
                command.args(["-p", "--output-format", "text", "--trust"]);
                command.args(match step.access {
                    Access::ReadCode => ["--mode", "ask"].as_slice(),
                    // `check` refuses `edit_code`: Cursor cannot edit without running commands.
                    Access::EditCode | Access::RunCommands => &["--force"],
                });
                command.arg(prompt);
                (command, String::new())
            }
        }
    }

    /// A command line in the person's shell.
    pub(crate) fn shell(line: &str) -> Command {
        let mut command = Command::new(login_shell());
        command.args(["-l", "-c", line]);
        command
    }

    /// An app started from the desktop has a short `PATH`: programs are looked for in the shell's.
    fn command(&self, program: &PathBuf) -> Command {
        let mut command = Command::new(program);
        if let Some(path) = self.path.get_or_init(shell_path) {
            command.env("PATH", path);
        }
        command
    }
}

fn claude_rights(access: Access) -> Vec<&'static str> {
    match access {
        Access::ReadCode => vec![
            "--permission-mode",
            "dontAsk",
            "--tools",
            READING,
            "--allowedTools",
            READING,
        ],
        // Edits are accepted inside the folder it runs in, and nowhere else.
        Access::EditCode => vec![
            "--permission-mode",
            "acceptEdits",
            "--tools",
            "Read,Grep,Glob,Edit,Write",
            "--allowedTools",
            READING,
        ],
        Access::RunCommands => vec!["--permission-mode", "bypassPermissions"],
    }
}

fn login_shell() -> OsString {
    std::env::var_os("SHELL").unwrap_or_else(|| "/bin/sh".into())
}

fn shell_path() -> Option<OsString> {
    let said = Command::new(login_shell())
        .args(["-l", "-c", "printf '\\n%s' \"$PATH\""])
        .output()
        .ok()?;
    // Whatever the profile prints comes before.
    let text = String::from_utf8(said.stdout).ok()?;
    let path = text.lines().last()?;
    (!path.is_empty()).then(|| path.into())
}
