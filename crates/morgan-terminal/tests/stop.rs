//! The stop sequence over the probe's table (docs/spikes/terminal-component.md, "Process
//! groups"): background jobs, `nohup`, SIGHUP-ignoring and foreground children stop; a process
//! that left the session keeps running. Quitting stops every terminal at once.

#![cfg(target_os = "linux")]

mod common;

use std::time::{Duration, Instant};

use common::{SOON, bash, eventually};
use morgan_terminal::{GRACE, Options, Program, Terminals};

/// Live (not zombie) processes whose command line is `sleep <seconds>`.
fn sleeping(seconds: &str) -> Vec<i32> {
    let wanted = format!("sleep\0{seconds}\0");
    std::fs::read_dir("/proc")
        .unwrap()
        .filter_map(|entry| entry.ok()?.file_name().to_str()?.parse::<i32>().ok())
        .filter(|pid| {
            let cmdline = std::fs::read(format!("/proc/{pid}/cmdline")).unwrap_or_default();
            let stat = std::fs::read_to_string(format!("/proc/{pid}/stat")).unwrap_or_default();
            cmdline.ends_with(wanted.as_bytes()) && !stat.contains(") Z ")
        })
        .collect()
}

fn kill(pids: &[i32]) {
    for pid in pids {
        let _ = std::process::Command::new("kill")
            .args(["-9", &pid.to_string()])
            .status();
    }
}

#[test]
fn stopping_ends_the_session_and_spares_what_left_it() {
    let terminal = bash();
    assert!(common::prompted(&terminal));
    terminal
        .write(
            b"sleep 4101 &\n\
              nohup sleep 4102 >/dev/null 2>&1 &\n\
              (trap '' HUP; exec sleep 4103) &\n\
              setsid sleep 4104 &\n\
              bash -c 'sleep 4105 & sleep 4106'\n",
        )
        .unwrap();
    let started = ["4101", "4102", "4103", "4104", "4105", "4106"];
    assert!(eventually(SOON, || started
        .iter()
        .all(|s| !sleeping(s).is_empty())));
    assert!(terminal.foreground().is_some());

    let report = terminal.stop(GRACE);

    assert!(report.exit.is_some());
    assert!(
        report.killed >= 2,
        "nohup and the HUP-ignoring job need SIGKILL: {report:?}"
    );
    for seconds in ["4101", "4102", "4103", "4105", "4106"] {
        assert!(
            eventually(SOON, || sleeping(seconds).is_empty()),
            "sleep {seconds} survived"
        );
    }
    let daemon = sleeping("4104");
    assert_eq!(
        daemon.len(),
        1,
        "a process that left the session is not touched"
    );
    kill(&daemon);
    // The last screen stays after a stop.
    assert!(terminal.screen_text().contains("sleep 4105"));
}

#[test]
fn quitting_stops_every_terminal_in_one_grace() {
    let terminals = Terminals::new();
    let options = Options {
        folder: std::env::temp_dir(),
        size: common::SIZE,
        program: Program::Command {
            program: "bash".into(),
            args: vec!["--norc".into(), "--noprofile".into(), "-i".into()],
        },
        scrollback: 100,
    };
    for id in ["checkout", "storefront"] {
        let terminal = terminals.open(id, &options).unwrap();
        assert!(common::prompted(&terminal));
        terminal
            .write(b"nohup sleep 4201 >/dev/null 2>&1 &\n")
            .unwrap();
    }
    assert!(eventually(SOON, || sleeping("4201").len() == 2));
    assert!(matches!(
        terminals.open("checkout", &options),
        Err(morgan_terminal::Error::Running(_))
    ));
    assert_eq!(terminals.running(), ["checkout", "storefront"]);

    let started = Instant::now();
    let stopped = terminals.stop_all(GRACE);
    assert!(
        started.elapsed() < GRACE * 2 + Duration::from_millis(800),
        "{:?}",
        started.elapsed()
    );

    assert_eq!(stopped.len(), 2);
    assert!(stopped.iter().all(|(_, report)| report.exit.is_some()));
    assert!(terminals.running().is_empty());
    assert!(eventually(SOON, || sleeping("4201").is_empty()));
    // An ended terminal can be opened again under its id (a restart); stopping it again is a no-op.
    assert_eq!(terminals.stop("checkout", GRACE).unwrap().killed, 0);
    assert!(terminals.stop("nobody", GRACE).is_err());
    let again = terminals.open("checkout", &options).unwrap();
    again.stop(GRACE);
}
