use std::path::Path;

use morgan_issues_core::{Store, StoreError, Tx};
use rusqlite::Connection;

use crate::schema::migrate;
use crate::transaction::{SqliteTx, failed};

pub struct SqliteStore {
    connection: Connection,
    new: bool,
}

impl SqliteStore {
    /// Opens the database file, creating it when missing.
    ///
    /// # Errors
    /// When the file cannot be opened or comes from a newer version.
    pub fn open(path: &Path) -> Result<Self, StoreError> {
        Self::prepare(Connection::open(path).map_err(failed)?)
    }

    /// A database that lives as long as the value, for tests.
    ///
    /// # Errors
    /// When SQLite cannot start.
    pub fn in_memory() -> Result<Self, StoreError> {
        Self::prepare(Connection::open_in_memory().map_err(failed)?)
    }

    fn prepare(mut connection: Connection) -> Result<Self, StoreError> {
        let new = migrate(&mut connection).map_err(StoreError)?;
        Ok(Self { connection, new })
    }

    /// Whether opening it created it: the only moment to put anything in it unasked.
    #[must_use]
    pub fn is_new(&self) -> bool {
        self.new
    }
}

impl Store for SqliteStore {
    fn begin(&mut self) -> Result<Box<dyn Tx + '_>, StoreError> {
        let transaction = self.connection.transaction().map_err(failed)?;
        Ok(Box::new(SqliteTx(transaction)))
    }
}
