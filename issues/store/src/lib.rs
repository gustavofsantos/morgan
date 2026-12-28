//! The SQLite adapter of the [`Store`](morgan_issues_core::Store) port.

mod documents;
mod schema;
mod sqlite;
mod transaction;

pub use sqlite::SqliteStore;
