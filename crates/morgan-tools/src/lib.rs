//! The tool registry shared by `morgan mcp` and in-app agents.
//!
//! Every capability an agent has is a [`Tool`] here: a name, a description, a JSON schema for
//! its input and output, and a handler over [`morgan_core::Store`]. Transports (the stdio MCP
//! server, the in-app agent loop) are thin adapters over [`Registry`]; a tool added to
//! [`Registry::standard`] reaches all of them. Nothing here depends on a transport.

mod blobs;
mod board;
mod board_history;
mod board_items;
mod board_op;
mod boards;
mod components;
mod doc;
mod health;
mod knowledge;
mod presence;
mod registry;
mod session;
mod settings;
mod tags;
mod todo;

pub use boards::BoardInfo;
pub use presence::{DocPresence, PublishPresence};
pub use registry::{AGENT_TOOLS, Actor, Caller, Registry, Schema, Tool, ToolContext, ToolError};

#[cfg(test)]
mod components_tests;
