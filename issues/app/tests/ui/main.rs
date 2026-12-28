//! The window used as a person uses it, over the real rules and a database in memory.
#![expect(
    clippy::panic,
    clippy::unwrap_used,
    reason = "test helpers fail by panicking"
)]

mod archive;
mod boards;
mod code;
mod documents;
mod fields;
mod frame;
mod issues;
mod remembered;
mod support;
mod window;
