//! Morgan's rules. Every call takes a [`Ctx`] (the workspace and who acts); every write becomes one
//! [`Change`](morgan_protocol::Change) of field-level ops in the [`Store`], and emits an
//! [`Event`](morgan_protocol::Event) to the [`EventSink`]. The core knows nothing of sockets, Tauri
//! or SQLite.

mod addenda;
mod agents;
mod apply;
mod boards;
mod comments;
mod ctx;
mod diagram;
mod edge;
mod error;
mod execute;
mod frame;
mod items;
mod mail;
mod member;
mod notes;
mod order;
mod projects;
mod recents;
mod refusal;
mod requests;
mod revert;
mod rights;
mod run_command;
mod runs;
mod search;
mod settings;
mod statuses;
mod store;
mod task_runs;
mod tasks;
mod template;
mod tokens;
mod view;
mod writer;

pub use agents::{DEFAULT_COMMAND, DEFAULT_INSTRUCTIONS, DEFAULT_TEMPLATE};
pub use ctx::Ctx;
pub use diagram::NewDiagram;
pub use edge::EdgeInit;
pub use error::CoreError;
pub use mail::Post;
pub use order::between;
pub use refusal::Refusal;
pub use requests::{DEFAULT_LEASE, DEFAULT_TTL, Decision, Outcome, Park, RequestFilter};
pub use run_command::parse_reply;
pub use runs::{Reply, RunInput, TEST_PROMPT};
pub use statuses::NewStatus;
pub use store::{Op, RecordKind, RecordRef, Store, StoreError, Tx};
pub use tokens::TOKEN_TTL;
pub use view::DIAGRAM_FORMAT;

use morgan_protocol::{Event, Millis, Work};

/// Where the core sends each event after its change is committed.
pub trait EventSink: Send {
    fn emit(&self, event: Event);
    /// An agent's work started or ended.
    fn work(&self, _work: Work) {}
    /// A message reached an agent's mailbox: the agent should run for `thread`.
    fn wake(&self, _agent: &str, _thread: &str) {}
}

/// A sink for callers that do not listen.
pub struct NoEvents;

impl EventSink for NoEvents {
    fn emit(&self, _event: Event) {}
}

/// The core: a store and a place for events.
pub struct Core {
    store: Box<dyn Store>,
    events: Box<dyn EventSink>,
    clock: fn() -> Millis,
    leases: tokens::Leases,
    location: Option<String>,
    /// The agents' runs going on, by workspace.
    runs: Vec<(String, Work)>,
    /// The thread each run reads, by the run's work id.
    running: Vec<(String, String)>,
}

impl Core {
    pub fn new(store: Box<dyn Store>, events: Box<dyn EventSink>) -> Self {
        Self {
            store,
            events,
            clock: now,
            leases: tokens::Leases::default(),
            location: None,
            runs: Vec::new(),
            running: Vec::new(),
        }
    }

    /// Replaces the clock, for tests that need fixed times.
    pub fn with_clock(mut self, clock: fn() -> Millis) -> Self {
        self.clock = clock;
        self
    }

    fn now(&self) -> Millis {
        (self.clock)()
    }
}

fn now() -> Millis {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis() as Millis)
        .unwrap_or_default()
}

pub(crate) fn new_id() -> String {
    uuid::Uuid::now_v7().to_string()
}
