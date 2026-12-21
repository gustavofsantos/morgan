//! Runs an agent's command the way a new terminal window would: in the person's login shell,
//! interactive, so its config (PATH, mise, Homebrew, exported variables) is all there. An app opened
//! from the Dock or a desktop launcher gets a bare environment; the login shell builds the real one.
//! stdout and stderr stay apart (pipes, no terminal), so the answer is not mixed with warnings.

use std::ffi::OsString;
use std::io;

/// The person's shell: `$SHELL`, or `/bin/sh` when it is not set.
pub(crate) fn login_shell() -> OsString {
    std::env::var_os("SHELL")
        .filter(|shell| !shell.is_empty())
        .unwrap_or_else(|| "/bin/sh".into())
}

/// `shell -l -i -c <command>`: fish, zsh, bash and sh all take these flags.
pub(crate) fn command(shell: &OsString, line: &str) -> tokio::process::Command {
    let mut command = tokio::process::Command::new(shell);
    command.args(["-l", "-i", "-c", line]);
    command
}

/// What the thread says when the shell itself doesn't start.
pub(crate) fn start_error(shell: &OsString, error: &io::Error) -> String {
    format!(
        "could not start your shell `{}`: {error}",
        shell.to_string_lossy()
    )
}

/// A hint for an exit code that means the shell didn't find the program.
pub(crate) fn not_found_hint(code: Option<i32>) -> Option<&'static str> {
    (code == Some(127)).then_some(
        "The shell did not find the command. Check that it runs in a new terminal window, or put its \
         full path in the agent's Advanced settings (`which <program>` in a terminal shows it).",
    )
}

/// stderr without what an interactive shell says when it has no terminal ("no job control in this
/// shell"), which is not the command's.
pub(crate) fn quiet(stderr: &str) -> String {
    const NOISE: [&str; 3] = [
        "job control",
        "cannot set terminal process group",
        "can't access tty",
    ];
    stderr
        .lines()
        .filter(|line| !NOISE.iter().any(|noise| line.contains(noise)))
        .collect::<Vec<_>>()
        .join("\n")
}
