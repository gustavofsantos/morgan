//! Where the app sends its commands: the daemon, or the rules themselves in a test.

use std::path::PathBuf;
use std::sync::{Mutex, PoisonError};

use morgan_issues_client::{Client, data_dir};
use morgan_issues_model::{Command, Reply};

pub trait Backend: Send + Sync + 'static {
    /// Sends a command and waits for the reply.
    ///
    /// # Errors
    /// When nothing answers.
    fn send(&self, command: Command) -> Result<Reply, String>;
}

/// The daemon of the data folder, started when needed.
pub struct DaemonBackend {
    dir: PathBuf,
    /// The `mi` binary, which also runs the daemon.
    program: PathBuf,
    client: Mutex<Option<Client>>,
}

impl DaemonBackend {
    /// # Errors
    /// When there is no home folder to keep data in.
    pub fn from_env() -> Result<Self, String> {
        let dir = data_dir().ok_or("no home folder: set MORGAN_ISSUES_HOME")?;
        let beside = std::env::current_exe()
            .ok()
            .and_then(|exe| Some(exe.parent()?.join("mi")))
            .filter(|path| path.is_file());
        Ok(Self {
            dir,
            program: beside.unwrap_or_else(|| "mi".into()),
            client: Mutex::new(None),
        })
    }
}

impl Backend for DaemonBackend {
    fn send(&self, command: Command) -> Result<Reply, String> {
        // A clone or a script takes long: it has a connection of its own, so reading goes on.
        if matches!(command, Command::Workspace(..)) {
            let mut client =
                Client::connect(&self.dir, &self.program).map_err(|e| e.to_string())?;
            return client.send(command).map_err(|e| e.to_string());
        }
        let mut slot = self.client.lock().unwrap_or_else(PoisonError::into_inner);
        let mut client = match slot.take() {
            Some(client) => client,
            None => Client::connect(&self.dir, &self.program).map_err(|e| e.to_string())?,
        };
        // A client that failed is dropped: the next command connects again.
        let reply = client.send(command).map_err(|e| e.to_string())?;
        *slot = Some(client);
        Ok(reply)
    }
}
