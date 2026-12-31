use std::fs::{self, File, TryLockError};
use std::os::unix::net::UnixListener;
use std::path::Path;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use morgan_ipc::{Handled, serve, socket_path};
use morgan_issues_automation::{Programs, Runner};
use morgan_issues_core::Core;
use morgan_issues_model::{Command, PROTOCOL_VERSION};
use morgan_issues_store::SqliteStore;
use morgan_issues_workspace::Workspaces;

use crate::DaemonError;
use crate::clock::now;
use crate::seed::seed;
use crate::tracker::Board;
use crate::triggers::{keep_time, written};

/// How long the daemon waits with nobody connected. Longer than a token lives, so leaving loses none.
pub const IDLE: Duration = Duration::from_mins(30);

/// Serves the data folder until stopped or idle. Returns at once when another daemon has it.
///
/// # Errors
/// When the folder, the database or the socket cannot be used.
pub fn run(dir: &Path, idle: Duration) -> Result<(), DaemonError> {
    fs::create_dir_all(dir)?;
    let lock = File::create(dir.join("daemon.lock"))?;
    match lock.try_lock() {
        Ok(()) => {}
        Err(TryLockError::WouldBlock) => return Ok(()),
        Err(TryLockError::Error(error)) => return Err(error.into()),
    }
    let store = SqliteStore::open(&dir.join("issues.db"))?;
    let new = store.is_new();
    let mut core = Core::new(Box::new(store), now);
    if new {
        seed(&mut core)?;
    }

    let socket = socket_path(dir);
    // The lock says no daemon is listening: a socket left there is stale.
    if socket.exists() {
        fs::remove_file(&socket)?;
    }
    let listener = UnixListener::bind(&socket)?;
    let core = Arc::new(Mutex::new(core));
    let workspaces = Arc::new(Workspaces::default());
    let board = Board {
        core: Arc::clone(&core),
        workspaces: Arc::clone(&workspaces),
    };
    let runner = Arc::new(Runner::new(
        dir.to_owned(),
        Box::new(board),
        Programs::found(),
    ));
    keep_time(&runner);
    let runs = Arc::clone(&runner);
    let served = serve(
        &listener,
        PROTOCOL_VERSION,
        idle,
        {
            let runner = Arc::clone(&runner);
            move || runner.busy()
        },
        move |command: Command| {
            let stop = command == Command::Stop;
            let answer = match command {
                // Git takes its time: the rules stay free meanwhile.
                Command::Workspace(auth, op) => workspaces.run(&core, &auth, &op),
                Command::Automation(op) => runs.answer(&op),
                Command::Write(auth, write) => written(&core, &runs, auth, write),
                command @ (Command::Read(_)
                | Command::RunWrite(..)
                | Command::RequestToken { .. }
                | Command::ReleaseToken(_)
                | Command::Stop) => core
                    .lock()
                    .unwrap_or_else(PoisonError::into_inner)
                    .run(command),
            };
            Handled { answer, stop }
        },
    );
    runner.stop_all();
    served?;
    fs::remove_file(&socket)?;
    Ok(())
}
