//! `morgan daemon`: holds a lock so only one runs, opens the store, and serves `app` and `mcp`
//! connections on a unix socket until nobody has been connected for a while.

mod connection;
mod gates;
mod runner;
mod shell;
mod testing;
mod version;

use std::io;
use std::os::unix::fs::PermissionsExt;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use morgan_core::{Core, EventSink};
use morgan_mcp::SharedCore;
use morgan_protocol::paths::RuntimePaths;
use morgan_protocol::{Event, ServerMessage, Work};
use morgan_store_sqlite::SqliteStore;
use tokio::net::UnixListener;
use tokio::sync::{Notify, broadcast, mpsc, watch};

pub use version::is_newer;

/// How the daemon runs.
#[derive(Clone, Debug)]
pub struct Options {
    pub paths: RuntimePaths,
    /// Exit after this long with no client connected.
    pub idle: Duration,
}

impl Options {
    pub fn new(paths: RuntimePaths) -> Self {
        let idle = std::env::var("MORGAN_IDLE_SECS")
            .ok()
            .and_then(|secs| secs.parse().ok())
            .map(Duration::from_secs)
            .unwrap_or(Duration::from_secs(5 * 60));
        Self { paths, idle }
    }
}

/// Why `run` returned.
#[derive(Debug, PartialEq, Eq)]
pub enum Exit {
    /// Another daemon holds the lock.
    AlreadyRunning,
    /// Nobody connected for the idle time.
    Idle,
    /// A newer client asked this one to make way.
    Outdated,
}

/// Sends events and works to every connected app, and wakes the agents.
struct BroadcastSink {
    events: broadcast::Sender<ServerMessage>,
    wakes: mpsc::UnboundedSender<runner::Wake>,
    pending: runner::Pending,
}

impl EventSink for BroadcastSink {
    fn emit(&self, event: Event) {
        let _ = self.events.send(ServerMessage::Event {
            event: Box::new(event),
        });
    }

    fn work(&self, work: Work) {
        let _ = self.events.send(ServerMessage::Work { work });
    }

    fn wake(&self, agent: &str, thread: &str) {
        self.pending.fetch_add(1, Ordering::SeqCst);
        if self
            .wakes
            .send((agent.to_owned(), thread.to_owned()))
            .is_err()
        {
            self.pending.fetch_sub(1, Ordering::SeqCst);
        }
    }
}

/// What every connection shares.
pub(crate) struct Shared {
    pub core: SharedCore,
    pub events: broadcast::Sender<ServerMessage>,
    pub clients: AtomicUsize,
    /// Agent runs queued or going on.
    pub pending: runner::Pending,
    pub next_connection: AtomicU64,
    pub last_seen: Mutex<Instant>,
    pub outdated: Notify,
    /// Turns true when the daemon stops, so every connection ends with it.
    pub stopped: watch::Receiver<bool>,
    /// The Claude Code approval gate, for the `MORGAN_GATE_CLAUDE` of every run.
    pub gate_claude: std::path::PathBuf,
}

/// Ends every connection when `run` ends, however it ends.
struct StopOnDrop(watch::Sender<bool>);

impl Drop for StopOnDrop {
    fn drop(&mut self) {
        let _ = self.0.send(true);
    }
}

impl Shared {
    pub fn touch(&self) {
        if let Ok(mut last) = self.last_seen.lock() {
            *last = Instant::now();
        }
    }
}

/// Runs the daemon until it is idle, outdated, or finds another one running.
pub async fn run(options: Options) -> io::Result<Exit> {
    let paths = &options.paths;
    prepare_dir(paths)?;
    let mut lock = std::fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(paths.lock())?;
    if lock.try_lock().is_err() {
        return Ok(Exit::AlreadyRunning);
    }
    // The lock file names the daemon that holds it.
    lock.set_len(0)?;
    std::io::Write::write_all(&mut lock, std::process::id().to_string().as_bytes())?;
    let store = SqliteStore::open(&paths.database()).map_err(|error| io::Error::other(error.0))?;
    let (events, _) = broadcast::channel(1024);
    let (stop, stopped) = watch::channel(false);
    let _stop = StopOnDrop(stop);
    let (wakes, woken) = mpsc::unbounded_channel();
    let pending = runner::Pending::default();
    let sink = BroadcastSink {
        events: events.clone(),
        wakes,
        pending: pending.clone(),
    };
    let core = Core::new(Box::new(store), Box::new(sink))
        .with_location(paths.database().display().to_string());
    let morgan = std::env::current_exe().unwrap_or_else(|_| "morgan".into());
    let gate_claude =
        gates::install(&paths.data, &morgan).unwrap_or_else(|_| gates::claude_gate(&paths.data));
    let shared = Arc::new(Shared {
        core: Arc::new(Mutex::new(core)),
        events,
        clients: AtomicUsize::new(0),
        pending,
        next_connection: AtomicU64::new(1),
        last_seen: Mutex::new(Instant::now()),
        outdated: Notify::new(),
        stopped,
        gate_claude,
    });
    // The lock is ours, so a socket file left behind is stale.
    let _ = std::fs::remove_file(paths.socket());
    let listener = UnixListener::bind(paths.socket())?;
    std::fs::set_permissions(paths.socket(), std::fs::Permissions::from_mode(0o600))?;
    eprintln!(
        "morgan daemon {} em {}",
        morgan_protocol::BUILD,
        paths.socket().display()
    );
    tokio::spawn(runner::run(woken, shared.clone()));
    let exit = serve(listener, shared, options.idle).await;
    let _ = std::fs::remove_file(paths.socket());
    drop(lock);
    exit
}

fn prepare_dir(paths: &RuntimePaths) -> io::Result<()> {
    std::fs::create_dir_all(&paths.dir)?;
    std::fs::set_permissions(&paths.dir, std::fs::Permissions::from_mode(0o700))?;
    std::fs::create_dir_all(&paths.data)
}

async fn serve(listener: UnixListener, shared: Arc<Shared>, idle: Duration) -> io::Result<Exit> {
    let tick = (idle / 4).clamp(Duration::from_millis(50), Duration::from_secs(5));
    let mut ticker = tokio::time::interval(tick);
    loop {
        tokio::select! {
            accepted = listener.accept() => {
                let (stream, _) = accepted?;
                shared.clients.fetch_add(1, Ordering::SeqCst);
                shared.touch();
                let shared = shared.clone();
                tokio::spawn(async move {
                    let mut stopped = shared.stopped.clone();
                    tokio::select! {
                        result = connection::handle(stream, shared.clone()) => {
                            if let Err(error) = result {
                                eprintln!("conexão encerrada: {error}");
                            }
                        }
                        _ = stopped.wait_for(|stopped| *stopped) => {}
                    }
                    shared.clients.fetch_sub(1, Ordering::SeqCst);
                    shared.touch();
                });
            }
            () = shared.outdated.notified() => return Ok(Exit::Outdated),
            _ = ticker.tick() => {
                if let Ok(mut core) = shared.core.lock() {
                    core.expire_tokens();
                    if let Err(error) = core.expire_requests(&morgan_core::Ctx::person()) {
                        eprintln!("os pedidos vencidos não expiraram: {error}");
                    }
                }
                let quiet = shared.last_seen.lock().map(|last| last.elapsed()).unwrap_or_default();
                let busy = shared.clients.load(Ordering::SeqCst) + shared.pending.load(Ordering::SeqCst);
                if busy == 0 && quiet >= idle {
                    return Ok(Exit::Idle);
                }
            }
        }
    }
}
