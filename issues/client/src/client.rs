use std::fs::{self, File};
use std::os::unix::process::CommandExt;
use std::path::Path;
use std::process::{Command as Process, Stdio};

use morgan_ipc::{Channel, IpcError, connect};
use morgan_issues_model::{Command, PROTOCOL_VERSION, RUN_VAR, Reply};

#[derive(Debug, thiserror::Error)]
#[error(transparent)]
pub struct ClientError(#[from] IpcError);

pub struct Client {
    channel: Channel,
}

impl Client {
    /// Connects to the daemon of `dir`. When none runs, starts `program daemon run`.
    ///
    /// # Errors
    /// When no daemon can be reached.
    pub fn connect(dir: &Path, program: &Path) -> Result<Self, ClientError> {
        let spawn = || start(dir, program);
        Ok(Self {
            channel: connect(dir, PROTOCOL_VERSION, &spawn)?,
        })
    }

    /// Sends a command. A refusal is a [`Reply::Failed`].
    ///
    /// # Errors
    /// When the daemon cannot be reached.
    pub fn send(&mut self, command: Command) -> Result<Reply, ClientError> {
        let by_run = std::env::var_os(RUN_VAR).is_some();
        let command = if let Command::Write(auth, write) = command {
            if by_run {
                Command::RunWrite(auth, write)
            } else {
                Command::Write(auth, write)
            }
        } else {
            command
        };
        Ok(self.channel.call(command)?)
    }
}

/// Starts the daemon detached, so it outlives whoever asked first.
fn start(dir: &Path, program: &Path) -> std::io::Result<()> {
    fs::create_dir_all(dir)?;
    let log = File::create(dir.join("daemon.log"))?;
    Process::new(program)
        .args(["daemon", "run"])
        .env(crate::DATA_DIR_VAR, dir)
        .current_dir(dir)
        .process_group(0)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(log)
        .spawn()
        .map(drop)
}
