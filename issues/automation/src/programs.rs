//! The programs a run starts, and how each is told what it may do.

use std::ffi::OsString;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::OnceLock;
use std::thread;
use std::time::{Duration, Instant};

use morgan_issues_model::{Access, AgentKind, AgentStep};

/// How long a profile may take to say its `PATH`.
const SHELL_LIMIT: Duration = Duration::from_secs(10);
/// Linux takes no argument much longer than this.
const ARGUMENT_MAX: usize = 30_000;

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
                command.arg(crate::cut::cut(&prompt, ARGUMENT_MAX));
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

/// No tool is pre-approved: an allow rule reaches every folder of the computer. Reading needs no
/// approval in the folder it runs in, and what would need one is refused, as nobody is there.
fn claude_rights(access: Access) -> &'static [&'static str] {
    match access {
        Access::ReadCode => &["--permission-mode", "dontAsk", "--tools", "Read,Grep,Glob"],
        Access::EditCode => &[
            "--permission-mode",
            "acceptEdits",
            "--tools",
            "Read,Grep,Glob,Edit,Write",
        ],
        Access::RunCommands => &["--permission-mode", "bypassPermissions"],
    }
}

fn login_shell() -> OsString {
    std::env::var_os("SHELL").unwrap_or_else(|| "/bin/sh".into())
}

fn shell_path() -> Option<OsString> {
    let mut shell = Command::new(login_shell())
        .args(["-l", "-c", "printf '\\n%s' \"$PATH\""])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let began = Instant::now();
    while shell.try_wait().ok()?.is_none() {
        if began.elapsed() >= SHELL_LIMIT {
            drop(shell.kill());
            drop(shell.wait());
            return None;
        }
        thread::sleep(Duration::from_millis(20));
    }
    // Whatever the profile prints comes before.
    let text = String::from_utf8(shell.wait_with_output().ok()?.stdout).ok()?;
    let path = text.lines().last()?;
    (!path.is_empty()).then(|| path.into())
}
