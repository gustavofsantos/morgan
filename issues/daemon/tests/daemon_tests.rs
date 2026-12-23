//! One daemon per data folder.
#![expect(clippy::unwrap_used, reason = "test helpers fail by panicking")]

use std::path::{Path, PathBuf};
use std::thread;
use std::time::Duration;

use morgan_ipc::{Channel, connect};
use morgan_issues_daemon::run;
use morgan_issues_model::{Command, PROTOCOL_VERSION, Read, Reply};

fn start(dir: &Path) -> Channel {
    let folder: PathBuf = dir.into();
    let spawn = move || {
        let folder = folder.clone();
        thread::spawn(move || run(&folder, Duration::from_secs(20)).unwrap());
        Ok(())
    };
    connect(dir, PROTOCOL_VERSION, &spawn).unwrap()
}

#[test]
fn the_first_run_seeds_one_board_and_a_second_daemon_steps_aside() {
    let dir = tempfile::tempdir().unwrap();
    for _ in 0..2 {
        let mut channel = start(dir.path());
        run(dir.path(), Duration::from_secs(20)).unwrap();
        let reply: Reply = channel.call(Command::Read(Read::Boards)).unwrap();
        let Reply::Boards(boards) = reply else {
            panic!("{reply:?}")
        };
        assert_eq!(boards.len(), 1);
        assert_eq!(boards[0].id, "delivery");
        let stopped: Reply = channel.call(Command::Stop).unwrap();
        assert!(matches!(stopped, Reply::Done(_)));
        // The socket goes away once the daemon is done.
        while morgan_ipc::socket_path(dir.path()).exists() {
            thread::sleep(Duration::from_millis(5));
        }
    }
}
