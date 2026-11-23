//! The command a terminal starts: the person's login shell in the folder, with a terminal's
//! environment and without the app's own variables.

use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};

use portable_pty::CommandBuilder;

use crate::{Options, Program};

/// Shells tried after `$SHELL`, in order.
const FALLBACK_SHELLS: [&str; 2] = ["/bin/bash", "/bin/sh"];

/// The prefix of the app's own environment variables, which a terminal never inherits.
const APP_PREFIX: &str = "MORGAN_";

/// `$SHELL` when it names an existing file, else the first fallback that exists.
pub(crate) fn pick_shell(env_shell: Option<&OsStr>, exists: impl Fn(&Path) -> bool) -> PathBuf {
    let from_env = env_shell
        .filter(|shell| !shell.is_empty())
        .map(PathBuf::from)
        .filter(|shell| shell.is_absolute() && exists(shell));
    from_env.unwrap_or_else(|| {
        FALLBACK_SHELLS
            .iter()
            .map(PathBuf::from)
            .find(|shell| exists(shell))
            .unwrap_or_else(|| PathBuf::from(FALLBACK_SHELLS[1]))
    })
}

/// The shell a new terminal runs on this machine.
pub fn shell_path() -> PathBuf {
    pick_shell(std::env::var_os("SHELL").as_deref(), Path::is_file)
}

/// The UTF-8 locale set when the app's environment has no `LANG`.
pub(crate) fn default_lang() -> &'static str {
    if cfg!(target_os = "macos") {
        "en_US.UTF-8"
    } else {
        "C.UTF-8"
    }
}

/// The variables a terminal leaves out: the app's own.
pub(crate) fn is_app_variable(key: &OsStr) -> bool {
    key.to_string_lossy().starts_with(APP_PREFIX)
}

pub(crate) fn command(options: &Options) -> CommandBuilder {
    let mut cmd = match &options.program {
        Program::Shell => {
            let mut cmd = CommandBuilder::new(shell_path());
            cmd.args(["-l", "-i"]);
            cmd
        }
        Program::Command { program, args } => {
            let mut cmd = CommandBuilder::new(program);
            cmd.args(args);
            cmd
        }
    };
    cmd.cwd(&options.folder);
    let app_variables: Vec<OsString> = std::env::vars_os()
        .map(|(key, _)| key)
        .filter(|key| is_app_variable(key))
        .collect();
    for key in app_variables {
        cmd.env_remove(key);
    }
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    if cmd.get_env("LANG").is_none_or(OsStr::is_empty) {
        cmd.env("LANG", default_lang());
    }
    cmd
}
