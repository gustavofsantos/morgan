//! The contract between Morgan's pieces. Every type that crosses a process or language boundary is
//! born here; the frontend gets the same types generated as TypeScript (feature `ts`).

mod address;
mod diagram;
mod items;
mod mail;
mod project;
mod request;
mod wire;

pub mod paths;

pub use address::{Address, AddressError, Kind, SCHEME};
pub use diagram::*;
pub use items::*;
pub use mail::*;
pub use project::*;
pub use request::*;
pub use wire::*;

/// Bumped whenever a command, a reply or an event changes shape.
pub const PROTOCOL_VERSION: u32 = 12;

/// The version of this build of Morgan, shared by the app, the daemon and `morgan mcp`.
pub const VERSION: &str = env!("CARGO_PKG_VERSION");

/// [`VERSION`] and the time of this build's git commit (`0.3.1+1766080000`), what clients send in
/// [`Hello`] so a daemon left running from an older commit of the same version steps down.
pub const BUILD: &str = concat!(env!("CARGO_PKG_VERSION"), "+", env!("MORGAN_BUILD"));
