//! Finds an agent's command the way the user's terminal would. An app opened from the Dock or a
//! desktop launcher gets a bare PATH, without what the user's shell adds (Homebrew, mise, ~/.local/bin),
//! so the daemon asks the user's login shell for its PATH once and runs every command with it.

use std::ffi::OsString;
use std::io;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use tokio::sync::OnceCell;

/// How long the login shell may take to print its PATH.
const SHELL_WAIT: Duration = Duration::from_secs(3);

/// Folders where commands usually live, searched after the shell's PATH.
const USUAL: [&str; 4] = [
    "~/.local/bin",
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "/usr/bin",
];

/// The PATH that every agent's command runs with, read once per daemon.
pub(crate) async fn search_path() -> &'static str {
    static PATH: OnceCell<String> = OnceCell::const_new();
    PATH.get_or_init(|| async {
        let current = std::env::var("PATH").unwrap_or_default();
        let shell = login_path(std::env::var_os("SHELL"), SHELL_WAIT).await;
        let home = std::env::var("HOME").unwrap_or_default();
        let usual = USUAL.map(|dir| dir.replacen('~', &home, 1)).join(":");
        merge(&[shell.as_deref().unwrap_or(""), &current, &usual])
    })
    .await
}

/// The PATH that `shell -l -c 'printenv PATH'` prints (fish, zsh and bash all take this), or nothing
/// when there is no shell, it fails or it takes longer than `wait`.
pub(crate) async fn login_path(shell: Option<OsString>, wait: Duration) -> Option<String> {
    let mut command = tokio::process::Command::new(shell?);
    command
        .args(["-l", "-c", "printenv PATH"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    let output = tokio::time::timeout(wait, command.output())
        .await
        .ok()?
        .ok()?;
    let printed = String::from_utf8_lossy(&output.stdout);
    // A login shell may print a greeting first; the PATH is the last line.
    let path = printed
        .lines()
        .map(str::trim)
        .rfind(|line| !line.is_empty())?;
    (output.status.success() && path.contains('/')).then(|| path.to_owned())
}

/// The folders of every PATH in `paths`, in order, each once.
pub(crate) fn merge(paths: &[&str]) -> String {
    let mut seen: Vec<&str> = Vec::new();
    for dir in paths.iter().flat_map(|path| path.split(':')) {
        if !dir.is_empty() && !seen.contains(&dir) {
            seen.push(dir);
        }
    }
    seen.join(":")
}

/// Where `program` is on `path`; `None` for a program given with a folder, or one that isn't there.
pub(crate) fn find(program: &str, path: &str) -> Option<PathBuf> {
    if program.contains('/') {
        return None;
    }
    path.split(':')
        .filter(|dir| !dir.is_empty())
        .map(|dir| Path::new(dir).join(program))
        .find(|candidate| is_executable(candidate))
}

fn is_executable(file: &Path) -> bool {
    file.metadata()
        .is_ok_and(|meta| meta.is_file() && meta.permissions().mode() & 0o111 != 0)
}

/// What the thread says when the command doesn't start.
pub(crate) fn start_error(program: &str, error: &io::Error) -> String {
    if error.kind() == io::ErrorKind::NotFound {
        return format!(
            "could not start `{program}`: it isn't on your shell's PATH. Put the command's full path in \
             the agent's Advanced settings (`which {program}` in a terminal shows it)."
        );
    }
    format!("could not start `{program}`: {error}")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn script(dir: &Path, name: &str, body: &str) -> PathBuf {
        let file = dir.join(name);
        fs::write(&file, format!("#!/bin/sh\n{body}\n")).unwrap();
        fs::set_permissions(&file, fs::Permissions::from_mode(0o755)).unwrap();
        file
    }

    #[tokio::test]
    async fn reads_the_last_line_the_login_shell_prints() {
        let dir = tempfile::tempdir().unwrap();
        let shell = script(
            dir.path(),
            "shell",
            "echo 'Welcome'\necho '/opt/mise/shims:/usr/bin'",
        );
        let path = login_path(Some(shell.into()), SHELL_WAIT).await;
        assert_eq!(path.as_deref(), Some("/opt/mise/shims:/usr/bin"));
    }

    #[tokio::test]
    async fn gives_nothing_when_the_shell_fails_is_missing_or_slow() {
        let dir = tempfile::tempdir().unwrap();
        let failing = script(dir.path(), "failing", "echo /usr/bin\nexit 1");
        let slow = script(dir.path(), "slow", "sleep 5\necho /usr/bin");
        assert_eq!(login_path(Some(failing.into()), SHELL_WAIT).await, None);
        assert_eq!(
            login_path(Some("/nowhere/fish".into()), SHELL_WAIT).await,
            None
        );
        assert_eq!(
            login_path(Some(slow.into()), Duration::from_millis(200)).await,
            None
        );
        assert_eq!(login_path(None, SHELL_WAIT).await, None);
    }

    #[test]
    fn merges_paths_in_order_without_repeats() {
        assert_eq!(merge(&["/a:/b", "", "/b:/c:", "/a"]), "/a:/b:/c");
    }

    #[test]
    fn finds_an_executable_on_the_path() {
        let dir = tempfile::tempdir().unwrap();
        let bin = dir.path().join("bin");
        fs::create_dir(&bin).unwrap();
        let claude = script(&bin, "claude", "true");
        fs::write(dir.path().join("claude"), "not a program").unwrap();
        let path = format!("/nowhere:{}:{}", dir.path().display(), bin.display());
        assert_eq!(find("claude", &path), Some(claude));
        assert_eq!(find("cursor", &path), None);
        assert_eq!(find("/usr/bin/claude", &path), None);
    }

    #[tokio::test]
    async fn the_search_path_keeps_the_current_path() {
        let current = std::env::var("PATH").unwrap_or_default();
        let path = search_path().await;
        assert!(
            current
                .split(':')
                .filter(|dir| !dir.is_empty())
                .all(|dir| path.split(':').any(|d| d == dir))
        );
    }

    #[test]
    fn says_what_to_do_when_the_command_is_not_found() {
        let missing = start_error("claude", &io::Error::from(io::ErrorKind::NotFound));
        assert!(missing.starts_with("could not start `claude`"));
        assert!(missing.contains("Advanced"));
        let denied = start_error("claude", &io::Error::from(io::ErrorKind::PermissionDenied));
        assert!(!denied.contains("Advanced"));
    }
}
