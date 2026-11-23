//! Which shell a terminal starts, and the environment it gets.

use std::ffi::OsStr;
use std::path::{Path, PathBuf};

use crate::spawn::{command, default_lang, is_app_variable, pick_shell};
use crate::{Options, Size};

fn only(existing: &'static [&'static str]) -> impl Fn(&Path) -> bool {
    move |path| existing.iter().any(|item| Path::new(item) == path)
}

#[test]
fn the_shell_is_shell_then_bash_then_sh() {
    let all = only(&["/usr/bin/zsh", "/bin/bash", "/bin/sh"]);
    assert_eq!(
        pick_shell(Some(OsStr::new("/usr/bin/zsh")), &all),
        PathBuf::from("/usr/bin/zsh")
    );
    assert_eq!(pick_shell(None, &all), PathBuf::from("/bin/bash"));
    assert_eq!(
        pick_shell(Some(OsStr::new("")), &all),
        PathBuf::from("/bin/bash")
    );
    // A missing or relative $SHELL falls back.
    assert_eq!(
        pick_shell(Some(OsStr::new("/opt/fish")), &all),
        PathBuf::from("/bin/bash")
    );
    assert_eq!(
        pick_shell(Some(OsStr::new("zsh")), &all),
        PathBuf::from("/bin/bash")
    );
    assert_eq!(
        pick_shell(None, only(&["/bin/sh"])),
        PathBuf::from("/bin/sh")
    );
    assert_eq!(pick_shell(None, only(&[])), PathBuf::from("/bin/sh"));
}

#[test]
fn app_variables_are_the_morgan_ones() {
    assert!(is_app_variable(OsStr::new("MORGAN_DATA_DIR")));
    assert!(is_app_variable(OsStr::new("MORGAN_CONFIG")));
    assert!(!is_app_variable(OsStr::new("PATH")));
    assert!(!is_app_variable(OsStr::new("XMORGAN_X")));
}

#[test]
fn a_terminal_gets_a_terminal_environment_in_its_folder() {
    let folder = std::env::temp_dir();
    let cmd = command(&Options::shell(&folder, Size { cols: 80, rows: 24 }));
    assert_eq!(cmd.get_env("TERM"), Some(OsStr::new("xterm-256color")));
    assert_eq!(cmd.get_env("COLORTERM"), Some(OsStr::new("truecolor")));
    assert!(cmd.get_env("LANG").is_some_and(|lang| !lang.is_empty()));
    assert_eq!(cmd.get_cwd().map(PathBuf::from), Some(folder));
    assert_eq!(&cmd.get_argv()[1..], &["-l", "-i"]);
    assert!(default_lang().ends_with("UTF-8"));
}
