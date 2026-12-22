//! The app's side of the protocol: requests with ids and deadlines, events pushed back.

use std::collections::HashMap;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use morgan_protocol::{
    ClientKind, Command, ErrorBody, ErrorCode, Event, Outcome, Request, ServerMessage, Work,
};
use serde_json::Value;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt};
use tokio::net::unix::OwnedWriteHalf;
use tokio::sync::{Mutex, oneshot};

use crate::Daemon;

/// Every request gets an answer or this error after this long.
pub const REQUEST_DEADLINE: Duration = Duration::from_secs(10);

/// What the app hears without asking.
#[derive(Clone, Debug, PartialEq)]
pub enum ClientEvent {
    Event(Box<Event>),
    /// An agent's work started or ended.
    Work(Work),
    /// The connection was lost and made again (the daemon may have restarted): refetch.
    Reconnected,
}

type Pending = Arc<std::sync::Mutex<HashMap<u64, oneshot::Sender<Outcome>>>>;
type Listener = Arc<dyn Fn(ClientEvent) + Send + Sync>;

struct Live {
    write: OwnedWriteHalf,
    alive: Arc<std::sync::atomic::AtomicBool>,
}

/// One connection to the daemon, made on first use and again whenever it is lost.
pub struct AppClient {
    daemon: Daemon,
    live: Mutex<Option<Live>>,
    pending: Pending,
    next_id: AtomicU64,
    listener: Listener,
    connected_once: std::sync::atomic::AtomicBool,
}

fn error(code: ErrorCode, message: impl Into<String>) -> ErrorBody {
    ErrorBody {
        code,
        message: message.into(),
    }
}

impl AppClient {
    pub fn new(daemon: Daemon, listener: impl Fn(ClientEvent) + Send + Sync + 'static) -> Self {
        Self {
            daemon,
            live: Mutex::new(None),
            pending: Arc::default(),
            next_id: AtomicU64::new(1),
            listener: Arc::new(listener),
            connected_once: Default::default(),
        }
    }

    /// Sends a command and waits for its result.
    pub async fn request(&self, command: Command) -> Result<Value, ErrorBody> {
        let id = self.next_id.fetch_add(1, Ordering::SeqCst);
        let (tx, rx) = oneshot::channel();
        self.lock_pending().insert(id, tx);
        if let Err(failure) = self.send(&Request { id, command }).await {
            self.lock_pending().remove(&id);
            return Err(failure);
        }
        let outcome = tokio::time::timeout(REQUEST_DEADLINE, rx).await;
        self.lock_pending().remove(&id);
        match outcome {
            Ok(Ok(Outcome::Ok(value))) => Ok(value),
            Ok(Ok(Outcome::Error(body))) => Err(body),
            Ok(Err(_)) => Err(error(
                ErrorCode::Unavailable,
                "The connection to Morgan dropped",
            )),
            Err(_) => Err(error(ErrorCode::Unavailable, "Morgan is not responding")),
        }
    }

    fn lock_pending(&self) -> std::sync::MutexGuard<'_, HashMap<u64, oneshot::Sender<Outcome>>> {
        self.pending
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Connects now if the connection is down, starting the daemon if needed.
    pub async fn ensure_connected(&self) -> Result<(), ErrorBody> {
        let mut live = self.live.lock().await;
        self.revive(&mut live).await
    }

    /// Keeps the connection up, so events reach the app even while it sends nothing.
    pub async fn stay_connected(&self, every: Duration) {
        loop {
            let _ = self.ensure_connected().await;
            tokio::time::sleep(every).await;
        }
    }

    async fn revive(&self, live: &mut Option<Live>) -> Result<(), ErrorBody> {
        let dead = live
            .as_ref()
            .is_none_or(|live| !live.alive.load(Ordering::SeqCst));
        if dead {
            *live = Some(self.open().await?);
        }
        Ok(())
    }

    async fn send(&self, request: &Request) -> Result<(), ErrorBody> {
        let mut line = serde_json::to_vec(request)
            .map_err(|failure| error(ErrorCode::Invalid, failure.to_string()))?;
        line.push(b'\n');
        let mut live = self.live.lock().await;
        self.revive(&mut live).await?;
        let Some(current) = live.as_mut() else {
            return Err(error(ErrorCode::Unavailable, "no connection"));
        };
        if let Err(failure) = current.write.write_all(&line).await {
            *live = None;
            return Err(error(ErrorCode::Unavailable, failure.to_string()));
        }
        Ok(())
    }

    async fn open(&self) -> Result<Live, ErrorBody> {
        let connection = self
            .daemon
            .connect(ClientKind::App)
            .await
            .map_err(|failure| error(ErrorCode::Unavailable, failure.to_string()))?;
        let alive = Arc::new(std::sync::atomic::AtomicBool::new(true));
        tokio::spawn(read_loop(
            connection.read,
            self.pending.clone(),
            self.listener.clone(),
            alive.clone(),
        ));
        if self.connected_once.swap(true, Ordering::SeqCst) {
            (self.listener)(ClientEvent::Reconnected);
        }
        Ok(Live {
            write: connection.write,
            alive,
        })
    }
}

async fn read_loop(
    read: tokio::io::BufReader<tokio::net::unix::OwnedReadHalf>,
    pending: Pending,
    listener: Listener,
    alive: Arc<std::sync::atomic::AtomicBool>,
) {
    let mut lines = read.lines();
    while let Ok(Some(line)) = lines.next_line().await {
        match serde_json::from_str::<ServerMessage>(&line) {
            Ok(ServerMessage::Reply { id, outcome }) => {
                let waiting = pending
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner())
                    .remove(&id);
                if let Some(waiting) = waiting {
                    let _ = waiting.send(outcome);
                }
            }
            Ok(ServerMessage::Event { event }) => listener(ClientEvent::Event(event)),
            Ok(ServerMessage::Work { work }) => listener(ClientEvent::Work(work)),
            Err(_) => {}
        }
    }
    alive.store(false, Ordering::SeqCst);
    // Whoever still waits hears that the connection fell.
    pending
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .clear();
}
