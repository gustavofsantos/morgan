//! How the app and the CLI reach Morgan Issues. Nothing here knows a rule or a file format.

mod client;
mod data_dir;

pub use client::{Client, ClientError};
pub use data_dir::{DATA_DIR_VAR, data_dir};
