//! Helpers shared by the terminal tests: a scripted program in a PTY, and polling.

#![allow(dead_code)]

use std::time::{Duration, Instant};

use morgan_terminal::{Options, Program, SCROLLBACK, Size, Terminal};

pub const SIZE: Size = Size { cols: 80, rows: 24 };

/// `sh -c <script>` in a PTY, in the temp folder.
pub fn script(script: &str) -> Terminal {
    program("/bin/sh", &["-c", script])
}

pub fn program(program: &str, args: &[&str]) -> Terminal {
    Terminal::open(&Options {
        folder: std::env::temp_dir(),
        size: SIZE,
        program: Program::Command {
            program: program.to_owned(),
            args: args.iter().map(|arg| (*arg).to_owned()).collect(),
        },
        scrollback: SCROLLBACK,
    })
    .expect("the terminal opens")
}

/// An interactive bash without the person's rc files, so the prompt and jobs are predictable.
pub fn bash() -> Terminal {
    program("bash", &["--norc", "--noprofile", "-i"])
}

/// Polls `check` every few ms until it holds or `timeout` passes.
pub fn eventually(timeout: Duration, mut check: impl FnMut() -> bool) -> bool {
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        if check() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(5));
    }
    check()
}

pub const SOON: Duration = Duration::from_secs(10);

/// Waits for the shell's prompt (`$` or, as root, `#`).
pub fn prompted(terminal: &Terminal) -> bool {
    eventually(SOON, || {
        terminal.screen_text().trim_end().ends_with(['$', '#'])
    })
}
