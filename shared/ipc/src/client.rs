use std::io::BufReader;
use std::os::unix::net::UnixStream;
use std::path::Path;
use std::thread::sleep;
use std::time::Duration;

use serde::Serialize;
use serde::de::DeserializeOwned;

use crate::frame::{Request, read, write};
use crate::{IpcError, socket_path};

const TRIES: u32 = 250;
const PAUSE: Duration = Duration::from_millis(20);
/// A daemon started while an older one still held its lock gives up: start another after this.
const TRIES_PER_SPAWN: u32 = 25;

/// Starts the daemon of a data folder.
pub type Spawn<'a> = &'a dyn Fn() -> std::io::Result<()>;

/// An open connection.
pub struct Channel {
    stream: BufReader<UnixStream>,
}

impl Channel {
    /// Sends a question and waits for the answer.
    ///
    /// # Errors
    /// When the daemon cannot be reached or answers nonsense.
    pub fn call<Q: Serialize, A: DeserializeOwned>(&mut self, question: Q) -> Result<A, IpcError> {
        self.send(&Request::Call(question))?;
        self.receive()
    }

    fn send<Q: Serialize>(&mut self, request: &Request<Q>) -> Result<(), IpcError> {
        write(self.stream.get_mut(), request)
    }

    fn receive<A: DeserializeOwned>(&mut self) -> Result<A, IpcError> {
        read(&mut self.stream)?.ok_or(IpcError::Closed)
    }

    fn open(dir: &Path) -> Option<Self> {
        let stream = UnixStream::connect(socket_path(dir)).ok()?;
        Some(Self {
            stream: BufReader::new(stream),
        })
    }
}

/// Connects to the daemon of `dir`, starting one when none answers and replacing an older one.
///
/// # Errors
/// When no daemon of this version can be reached.
pub fn connect(dir: &Path, version: u32, spawn: Spawn<'_>) -> Result<Channel, IpcError> {
    let mut next_spawn = 0;
    for attempt in 0..TRIES {
        if let Some(mut channel) = Channel::open(dir) {
            // A daemon on its way out may drop the connection: that is one more try.
            if let Ok(theirs) = greet(&mut channel, version) {
                if theirs == version {
                    return Ok(channel);
                }
                if theirs > version {
                    return Err(IpcError::Newer(theirs));
                }
                channel.send(&Request::<()>::Retire)?;
                next_spawn = attempt + 1;
            }
        } else if attempt >= next_spawn {
            spawn()?;
            next_spawn = attempt + TRIES_PER_SPAWN;
        }
        sleep(PAUSE);
    }
    Err(IpcError::NoDaemon)
}

fn greet(channel: &mut Channel, version: u32) -> Result<u32, IpcError> {
    channel.send(&Request::<()>::Hello(version))?;
    channel.receive()
}
