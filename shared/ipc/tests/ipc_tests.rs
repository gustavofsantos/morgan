//! A client and a daemon talking over a real socket.
#![expect(clippy::unwrap_used, reason = "test helpers fail by panicking")]

use std::os::unix::net::UnixListener;
use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::thread::{self, JoinHandle};
use std::time::Duration;

use morgan_ipc::{Handled, IpcError, connect, serve, socket_path};

const LONG: Duration = Duration::from_mins(1);

/// An echo daemon that stops when asked to say "stop".
fn daemon(dir: &Path, version: u32, idle: Duration) -> JoinHandle<()> {
    let socket = socket_path(dir);
    drop(std::fs::remove_file(&socket));
    let listener = UnixListener::bind(&socket).unwrap();
    thread::spawn(move || {
        serve(
            &listener,
            version,
            idle,
            || false,
            |said: String| Handled {
                stop: said == "stop",
                answer: said,
            },
        )
        .unwrap();
    })
}

#[test]
fn a_question_gets_its_answer_and_stop_ends_the_daemon() {
    let dir = tempfile::tempdir().unwrap();
    let running = daemon(dir.path(), 1, LONG);
    let mut channel = connect(dir.path(), 1, &|| panic!("one is running")).unwrap();
    for said in ["hello", "stop"] {
        let answer: String = channel.call(said).unwrap();
        assert_eq!(answer, said);
    }
    running.join().unwrap();
    assert!(channel.call::<_, String>("x").is_err());
}

#[test]
fn a_daemon_is_started_when_none_answers_and_an_older_one_is_replaced() {
    let dir = tempfile::tempdir().unwrap();
    let old = daemon(dir.path(), 1, LONG);
    let starts = AtomicUsize::new(0);
    let spawn = || {
        starts.fetch_add(1, Ordering::SeqCst);
        daemon(dir.path(), 2, Duration::from_millis(500));
        Ok(())
    };
    // The old socket file stays behind after it leaves, as after a crash.
    connect(dir.path(), 2, &spawn).unwrap();
    old.join().unwrap();
    assert_eq!(starts.load(Ordering::SeqCst), 1);
}

#[test]
fn a_newer_daemon_is_left_alone() {
    let dir = tempfile::tempdir().unwrap();
    daemon(dir.path(), 3, LONG);
    let error = connect(dir.path(), 2, &|| Ok(())).err().unwrap();
    assert!(matches!(error, IpcError::Newer(3)));
}

#[test]
fn a_daemon_nobody_talks_to_leaves() {
    let dir = tempfile::tempdir().unwrap();
    daemon(dir.path(), 1, Duration::from_millis(50))
        .join()
        .unwrap();
}

#[test]
fn a_daemon_that_never_comes_up_is_an_error() {
    let dir = tempfile::tempdir().unwrap();
    let error = connect(dir.path(), 1, &|| Ok(())).err().unwrap();
    assert!(matches!(error, IpcError::NoDaemon));
}

#[test]
fn a_busy_daemon_stays_until_its_work_is_done() {
    let dir = tempfile::tempdir().unwrap();
    let socket = socket_path(dir.path());
    let listener = UnixListener::bind(&socket).unwrap();
    let asked = AtomicUsize::new(0);
    let echo = |said: String| Handled {
        stop: false,
        answer: said,
    };
    // Busy the first times it is asked, then done.
    let busy = || asked.fetch_add(1, Ordering::SeqCst) < 20;
    serve(&listener, 1, Duration::ZERO, busy, echo).unwrap();
    assert_eq!(asked.load(Ordering::SeqCst), 21);
}
