use std::fs::{self, File, TryLockError};
use std::os::unix::net::UnixListener;
use std::path::Path;
use std::sync::{Mutex, PoisonError};
use std::time::Duration;

use morgan_ipc::{Handled, serve, socket_path};
use morgan_issues_core::Core;
use morgan_issues_model::{AutomationOp, Command, PROTOCOL_VERSION, Read, Reply};
use morgan_issues_store::SqliteStore;
use morgan_issues_workspace::Workspaces;

use crate::DaemonError;
use crate::clock::now;
use crate::seed::seed;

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
    let core = Mutex::new(core);
    let workspaces = Workspaces::default();
    let dir = dir.to_owned();
    serve(
        &listener,
        PROTOCOL_VERSION,
        idle,
        move |command: Command| {
            let stop = command == Command::Stop;
            let answer = match command {
                // Git takes its time: the rules stay free meanwhile.
                Command::Workspace(auth, op) => workspaces.run(&core, &auth, &op),
                Command::Automation(op) => automations(&dir, &core, &op),
                command @ (Command::Read(_)
                | Command::Write(..)
                | Command::RequestToken { .. }
                | Command::ReleaseToken(_)
                | Command::Stop) => core
                    .lock()
                    .unwrap_or_else(PoisonError::into_inner)
                    .run(command),
            };
            Handled { answer, stop }
        },
    )?;
    fs::remove_file(&socket)?;
    Ok(())
}

/// Checked against the boards as they are now.
fn automations(dir: &Path, core: &Mutex<Core>, op: &AutomationOp) -> Reply {
    let mut core = core.lock().unwrap_or_else(PoisonError::into_inner);
    let Reply::Boards(listed) = core.run(Command::Read(Read::Boards)) else {
        return morgan_issues_automation::answer(dir, op, &[]);
    };
    let boards: Vec<_> = listed
        .into_iter()
        .filter_map(|board| {
            let read = core.run(Command::Read(Read::Board(board.id)));
            if let Reply::Board(view) = read {
                Some(view)
            } else {
                None
            }
        })
        .collect();
    drop(core);
    morgan_issues_automation::answer(dir, op, &boards)
}
