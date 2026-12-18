//! The contract between Morgan's pieces. Every type that crosses a process or language boundary is
//! born here; the frontend gets the same types generated as TypeScript (feature `ts`).

mod address;
mod diagram;
mod items;
mod mail;
mod project;
mod wire;

pub mod paths;

pub use address::{Address, AddressError, Kind, SCHEME};
pub use diagram::*;
pub use items::*;
pub use mail::*;
pub use project::*;
pub use wire::*;

/// Bumped whenever a command, a reply or an event changes shape.
pub const PROTOCOL_VERSION: u32 = 8;

/// The version of this build of Morgan, shared by the app, the daemon and `morgan mcp`.
pub const VERSION: &str = env!("CARGO_PKG_VERSION");
