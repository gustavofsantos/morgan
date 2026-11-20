//! Morgan core: the library shared by the desktop app and `morgan mcp`.
//!
//! M0 scope: locate the app data folder and open the SQLite store in WAL mode.
//! The CRDT library, canvas and MCP access mode are still open decisions
//! (see the engineering doc), so nothing here depends on them yet.

use std::path::{Path, PathBuf};

use rusqlite::Connection;

pub const VERSION: &str = env!("CARGO_PKG_VERSION");

/// Folder name under the platform data dir (`~/.local/share` on Linux,
/// `~/Library/Application Support` on macOS). Never inside a work repo.
const APP_DIR_NAME: &str = "morgan";
const STORE_FILE_NAME: &str = "morgan.sqlite3";
/// Overrides the data folder; used by tests and for running isolated instances.
pub const DATA_DIR_ENV: &str = "MORGAN_DATA_DIR";

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("no platform data directory found; set {DATA_DIR_ENV}")]
    NoDataDir,
    #[error("cannot create data directory {path}: {source}")]
    CreateDataDir { path: PathBuf, source: std::io::Error },
    #[error("sqlite: {0}")]
    Sqlite(#[from] rusqlite::Error),
    #[error("store schema version {found} is newer than this build supports ({supported})")]
    SchemaTooNew { found: i64, supported: i64 },
}

pub type Result<T> = std::result::Result<T, Error>;

/// Resolves the app data folder, creating it if missing.
pub fn data_dir() -> Result<PathBuf> {
    let dir = match std::env::var_os(DATA_DIR_ENV) {
        Some(custom) => PathBuf::from(custom),
        None => dirs::data_dir().ok_or(Error::NoDataDir)?.join(APP_DIR_NAME),
    };
    std::fs::create_dir_all(&dir)
        .map_err(|source| Error::CreateDataDir { path: dir.clone(), source })?;
    Ok(dir)
}

/// Ordered schema migrations; index + 1 is the schema version it produces.
const MIGRATIONS: &[&str] = &["CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);"];

pub struct Store {
    conn: Connection,
    path: PathBuf,
}

impl Store {
    /// Opens the store in the default data folder.
    pub fn open_default() -> Result<Self> {
        Self::open(&data_dir()?.join(STORE_FILE_NAME))
    }

    pub fn open(path: &Path) -> Result<Self> {
        let conn = Connection::open(path)?;
        // WAL lets the app and `morgan mcp` read and write the same file concurrently.
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "foreign_keys", true)?;
        conn.busy_timeout(std::time::Duration::from_secs(5))?;
        let mut store = Self { conn, path: path.to_path_buf() };
        store.migrate()?;
        Ok(store)
    }

    fn migrate(&mut self) -> Result<()> {
        let supported = MIGRATIONS.len() as i64;
        let found: i64 = self.conn.pragma_query_value(None, "user_version", |row| row.get(0))?;
        if found > supported {
            return Err(Error::SchemaTooNew { found, supported });
        }
        let tx = self.conn.transaction()?;
        for (index, sql) in MIGRATIONS.iter().enumerate().skip(found as usize) {
            tx.execute_batch(sql)?;
            tx.pragma_update(None, "user_version", index as i64 + 1)?;
        }
        tx.commit()?;
        Ok(())
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn status(&self) -> Result<StoreStatus> {
        Ok(StoreStatus {
            path: self.path.clone(),
            journal_mode: self.conn.pragma_query_value(None, "journal_mode", |row| row.get(0))?,
            schema_version: self.conn.pragma_query_value(None, "user_version", |row| row.get(0))?,
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StoreStatus {
    pub path: PathBuf,
    pub journal_mode: String,
    pub schema_version: i64,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opens_new_store_in_wal_mode_at_latest_schema() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("s.sqlite3")).unwrap();
        let status = store.status().unwrap();
        assert_eq!(status.journal_mode, "wal");
        assert_eq!(status.schema_version, MIGRATIONS.len() as i64);
    }

    #[test]
    fn reopening_keeps_schema_and_data() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("s.sqlite3");
        Store::open(&path)
            .unwrap()
            .conn
            .execute("INSERT INTO meta (key, value) VALUES ('k', 'v')", [])
            .unwrap();
        let store = Store::open(&path).unwrap();
        let value: String =
            store.conn.query_row("SELECT value FROM meta WHERE key = 'k'", [], |r| r.get(0)).unwrap();
        assert_eq!(value, "v");
    }

    #[test]
    fn refuses_store_from_newer_build() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("s.sqlite3");
        Connection::open(&path).unwrap().pragma_update(None, "user_version", 999).unwrap();
        assert!(matches!(Store::open(&path), Err(Error::SchemaTooNew { found: 999, .. })));
    }
}
