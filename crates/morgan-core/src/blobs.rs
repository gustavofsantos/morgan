//! The local blob store (#145): images, files and CSVs dropped on a board, as content-addressed
//! files in `<data_dir>/blobs/`, named by the SHA-256 of their bytes. The `blobs` table records
//! what each one is (size, MIME type, original name). Shape and rules: docs/data-model.md, "Blobs".
//!
//! - A write goes to a temp file in the blob folder, is synced, then renamed to its hash, so a
//!   reader never sees half a blob. The same bytes stored twice keep one file and one row.
//! - Blobs are never deleted (no hard deletes; collecting unreferenced blobs is out of scope).
//! - Every read is by hash, and a hash must be 64 lowercase hex characters, so a caller can only
//!   reach files inside the blob folder.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

use rusqlite::{OptionalExtension, params};
use serde::Serialize;
use sha2::{Digest, Sha256};

use crate::{Error, Result, Store};

/// The folder next to the store file that holds the blobs.
pub const BLOB_DIR: &str = "blobs";

/// What the store knows about one blob.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct BlobInfo {
    /// SHA-256 of the bytes, 64 lowercase hex characters. Also the file name.
    pub hash: String,
    /// Bytes.
    pub size: i64,
    pub mime: String,
    /// The original file name, as dropped ("price-sheet.csv"); empty when there was none.
    pub name: String,
    /// Milliseconds since the Unix epoch, when the blob was first stored.
    pub created_at: i64,
}

/// The SHA-256 of `bytes`, as 64 lowercase hex characters.
pub fn hash_of(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

/// Refuses anything that is not a SHA-256 in lowercase hex: no separators, no dots, no other names.
pub fn check_hash(hash: &str) -> Result<()> {
    let valid = hash.len() == 64 && hash.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'));
    if valid {
        Ok(())
    } else {
        Err(Error::InvalidBlob(format!(
            "{hash:?} is not a blob hash (64 lowercase hex characters)"
        )))
    }
}

fn io(path: &Path) -> impl FnOnce(std::io::Error) -> Error + '_ {
    move |source| Error::BlobIo {
        path: path.to_path_buf(),
        source,
    }
}

impl Store {
    /// The blob folder: `blobs/` next to the store file.
    pub fn blob_dir(&self) -> PathBuf {
        let data_dir = self.path.parent().unwrap_or_else(|| Path::new("."));
        data_dir.join(BLOB_DIR)
    }

    /// The file of a stored blob. Refuses a malformed hash and a blob the store does not have, so
    /// the path is always a file inside the blob folder.
    pub fn blob_path(&self, hash: &str) -> Result<PathBuf> {
        check_hash(hash)?;
        let path = self.blob_dir().join(hash);
        if self.blob_info(hash)?.is_none() || !path.is_file() {
            return Err(Error::BlobMissing(hash.to_owned()));
        }
        Ok(path)
    }

    /// Stores `bytes` and returns their record. Storing bytes the store already has writes no
    /// file and keeps the first record (its name and MIME type).
    pub fn put_blob(&mut self, bytes: &[u8], mime: &str, name: &str) -> Result<BlobInfo> {
        let _span = tracing::info_span!("core.put_blob", size = bytes.len()).entered();
        let mime = mime.trim();
        if mime.is_empty() {
            return Err(Error::InvalidBlob("a blob needs a MIME type".to_owned()));
        }
        let hash = hash_of(bytes);
        let dir = self.blob_dir();
        fs::create_dir_all(&dir).map_err(io(&dir))?;
        write_file(&dir, &hash, bytes)?;
        let size = i64::try_from(bytes.len()).unwrap_or(i64::MAX);
        self.conn.execute(
            "INSERT OR IGNORE INTO blobs (hash, size, mime, name, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![hash, size, mime, name.trim(), crate::board::now_ms()],
        )?;
        self.blob_info(&hash)?
            .ok_or_else(|| Error::BlobMissing(hash.clone()))
    }

    /// The record of a blob, or `None` when the store does not have it.
    pub fn blob_info(&self, hash: &str) -> Result<Option<BlobInfo>> {
        check_hash(hash)?;
        Ok(self
            .conn
            .query_row(
                "SELECT hash, size, mime, name, created_at FROM blobs WHERE hash = ?1",
                [hash],
                |row| {
                    Ok(BlobInfo {
                        hash: row.get(0)?,
                        size: row.get(1)?,
                        mime: row.get(2)?,
                        name: row.get(3)?,
                        created_at: row.get(4)?,
                    })
                },
            )
            .optional()?)
    }

    /// A blob's record and bytes.
    pub fn read_blob(&self, hash: &str) -> Result<(BlobInfo, Vec<u8>)> {
        let _span = tracing::info_span!("core.read_blob").entered();
        let path = self.blob_path(hash)?;
        let info = self
            .blob_info(hash)?
            .ok_or_else(|| Error::BlobMissing(hash.to_owned()))?;
        let bytes = fs::read(&path).map_err(io(&path))?;
        Ok((info, bytes))
    }
}

/// Writes `bytes` to `<dir>/<hash>` through a temp file in the same folder (so the rename is
/// atomic). A file already there with this name holds these bytes, so it is left as it is.
fn write_file(dir: &Path, hash: &str, bytes: &[u8]) -> Result<()> {
    let target = dir.join(hash);
    if target.is_file() {
        return Ok(());
    }
    let temp = dir.join(format!(".{hash}.{}.tmp", uuid::Uuid::new_v4()));
    let written = (|| {
        let mut file = fs::File::create(&temp)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        fs::rename(&temp, &target)
    })();
    if let Err(source) = written {
        let _ = fs::remove_file(&temp);
        return Err(Error::BlobIo {
            path: target,
            source,
        });
    }
    Ok(())
}
