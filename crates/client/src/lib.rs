//! How the app and `morgan mcp` reach the daemon: try the socket, spawn `morgan daemon` when nobody
//! answers, and say hello. [`AppClient`] then sends commands with a deadline and hands over events.

mod app;

use std::path::PathBuf;
use std::process::Stdio;
use std::time::{Duration, Instant};

use morgan_protocol::paths::RuntimePaths;
use morgan_protocol::{BUILD, ClientKind, Hello, PROTOCOL_VERSION, Welcome};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::UnixStream;
use tokio::net::unix::{OwnedReadHalf, OwnedWriteHalf};

pub use app::{AppClient, ClientEvent, REQUEST_DEADLINE};

/// How long to wait for a daemon that was just spawned.
const START_DEADLINE: Duration = Duration::from_secs(10);

#[derive(Debug, thiserror::Error)]
pub enum ClientError {
    #[error("{0}")]
    Refused(String),
    #[error("Morgan is not responding: {0}")]
    Unavailable(String),
}

/// Where the daemon is and how to start it.
#[derive(Clone, Debug)]
pub struct Daemon {
    pub paths: RuntimePaths,
    /// The `morgan` binary, run as `morgan daemon`.
    pub program: PathBuf,
}

/// A connection the daemon said hello to.
pub struct Connection {
    /// Buffered: bytes after the welcome line are already in it.
    pub read: BufReader<OwnedReadHalf>,
    pub write: OwnedWriteHalf,
    pub daemon_version: String,
}

impl Daemon {
    /// Connects, spawning the daemon when nobody answers and replacing it when it is older.
    pub async fn connect(&self, kind: ClientKind) -> Result<Connection, ClientError> {
        let deadline = Instant::now() + START_DEADLINE;
        let mut spawned = false;
        loop {
            match self.try_connect(kind).await {
                Ok(Attempt::Ready(connection)) => return Ok(connection),
                Ok(Attempt::Refused(message)) => return Err(ClientError::Refused(message)),
                // The old daemon is leaving; start ours once it has.
                Ok(Attempt::Outdated) => spawned = false,
                Err(_) if !spawned => {
                    self.spawn()?;
                    spawned = true;
                }
                Err(_) => {}
            }
            if Instant::now() >= deadline {
                return Err(ClientError::Unavailable("the daemon did not start".into()));
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    }

    async fn try_connect(&self, kind: ClientKind) -> std::io::Result<Attempt> {
        let stream = UnixStream::connect(self.paths.socket()).await?;
        let (read, mut write) = stream.into_split();
        let hello = Hello {
            protocol: PROTOCOL_VERSION,
            version: BUILD.into(),
            client: kind,
        };
        let mut line = serde_json::to_vec(&hello).map_err(std::io::Error::other)?;
        line.push(b'\n');
        write.write_all(&line).await?;
        let mut read = BufReader::new(read);
        let mut answer = String::new();
        tokio::time::timeout(REQUEST_DEADLINE, read.read_line(&mut answer))
            .await
            .map_err(|_| std::io::Error::new(std::io::ErrorKind::TimedOut, "no response"))??;
        let welcome: Welcome = serde_json::from_str(&answer)
            .map_err(|error| std::io::Error::new(std::io::ErrorKind::InvalidData, error))?;
        Ok(match welcome {
            Welcome::Ok { version } => Attempt::Ready(Connection {
                read,
                write,
                daemon_version: version,
            }),
            Welcome::Outdated { .. } => Attempt::Outdated,
            Welcome::Refused { message } => Attempt::Refused(message),
        })
    }

    /// Starts `morgan daemon` on its own, so it outlives this process.
    fn spawn(&self) -> Result<(), ClientError> {
        use std::os::unix::process::CommandExt;
        let unavailable = |error: std::io::Error| ClientError::Unavailable(error.to_string());
        std::fs::create_dir_all(&self.paths.dir).map_err(unavailable)?;
        let log = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(self.paths.log())
            .map_err(unavailable)?;
        std::process::Command::new(&self.program)
            .arg("daemon")
            .env("MORGAN_HOME", &self.paths.dir)
            .env("MORGAN_DATA_DIR", &self.paths.data)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(log)
            .process_group(0)
            .spawn()
            .map(drop)
            .map_err(unavailable)
    }
}

enum Attempt {
    Ready(Connection),
    Outdated,
    Refused(String),
}
