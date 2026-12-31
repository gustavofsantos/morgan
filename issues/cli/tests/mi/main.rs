//! An agent working only through `mi`, with the real binary and the daemon it starts.
#![expect(clippy::unwrap_used, reason = "test helpers fail by panicking")]

mod agent;
mod automation;
mod stopping;
mod support;
mod wait;
mod whiteboard;
mod workspace;
