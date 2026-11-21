use super::{CredentialError, CredentialKey, CredentialLock, CredentialRecord, CredentialStore};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use ring::{
    digest::{Context, SHA256},
    rand::{SecureRandom, SystemRandom},
};
use rustix::{
    fd::OwnedFd,
    fs::{self, AtFlags, FileType, FlockOperation, Mode, OFlags},
    io::Errno,
    process::geteuid,
};
use serde::{Deserialize, Serialize};
use std::{fs::File, io::BufReader, path::PathBuf};

const DIRECTORY: &str = "credentials";
const DIRECTORY_MODE: Mode = Mode::RWXU;
const FILE_MODE: Mode = Mode::RUSR.union(Mode::WUSR);
const OPEN_DIRECTORY: OFlags = OFlags::RDONLY
    .union(OFlags::DIRECTORY)
    .union(OFlags::CLOEXEC);

/// A private file store beneath the application's resolved data directory.
pub struct FileCredentialStore {
    data_dir: PathBuf,
}

impl FileCredentialStore {
    pub fn new(data_dir: impl Into<PathBuf>) -> Self {
        Self {
            data_dir: data_dir.into(),
        }
    }

    fn open_directory(&self, create: bool) -> Result<Option<OwnedFd>, CredentialError> {
        if create {
            std::fs::create_dir_all(&self.data_dir)?;
        }
        let Some(root) = open_if_present(fs::open(&self.data_dir, OPEN_DIRECTORY, Mode::empty()))?
        else {
            return Ok(None);
        };
        if create {
            match fs::mkdirat(&root, DIRECTORY, DIRECTORY_MODE) {
                Ok(()) => fs::fsync(&root).map_err(io_error)?,
                Err(Errno::EXIST) => {}
                Err(error) => return Err(io_error(error)),
            }
        }
        let directory = open_if_present(fs::openat(
            &root,
            DIRECTORY,
            OPEN_DIRECTORY | OFlags::NOFOLLOW,
            Mode::empty(),
        ))?;
        if let Some(directory) = directory.as_ref() {
            let stat = fs::fstat(directory).map_err(io_error)?;
            if stat.st_uid != geteuid().as_raw()
                || Mode::from_raw_mode(stat.st_mode) != DIRECTORY_MODE
            {
                return Err(CredentialError::UnsafeStorage);
            }
        }
        Ok(directory)
    }
}

impl CredentialStore for FileCredentialStore {
    fn try_lock(&self, key: &CredentialKey) -> Result<Option<CredentialLock>, CredentialError> {
        let directory = self
            .open_directory(true)?
            .ok_or(CredentialError::UnsafeStorage)?;
        let file = fs::openat(
            &directory,
            format!("{}.lock", record_name(key)),
            OFlags::RDWR | OFlags::CREATE | OFlags::NOFOLLOW | OFlags::NONBLOCK | OFlags::CLOEXEC,
            FILE_MODE,
        )
        .map_err(io_error)?;
        check_private_file(&file)?;
        match fs::flock(&file, FlockOperation::NonBlockingLockExclusive) {
            Ok(()) => Ok(Some(Box::new(file))),
            Err(Errno::WOULDBLOCK) => Ok(None),
            Err(error) => Err(io_error(error)),
        }
    }

    fn get(&self, key: &CredentialKey) -> Result<Option<CredentialRecord>, CredentialError> {
        let Some(directory) = self.open_directory(false)? else {
            return Ok(None);
        };
        let Some(file) = open_if_present(fs::openat(
            &directory,
            record_name(key),
            OFlags::RDONLY | OFlags::NOFOLLOW | OFlags::NONBLOCK | OFlags::CLOEXEC,
            Mode::empty(),
        ))?
        else {
            return Ok(None);
        };
        check_private_file(&file)?;

        let mut decoder = serde_json::Deserializer::from_reader(BufReader::new(File::from(file)));
        let record =
            RecordFormat::deserialize(&mut decoder).map_err(|_| CredentialError::InvalidRecord)?;
        decoder.end().map_err(|_| CredentialError::InvalidRecord)?;
        if &record.key != key {
            return Err(CredentialError::InvalidRecord);
        }
        Ok(Some(record))
    }

    fn put(&self, record: &CredentialRecord) -> Result<(), CredentialError> {
        let directory = self
            .open_directory(true)?
            .ok_or(CredentialError::UnsafeStorage)?;
        let mut randomness = [0; 16];
        SystemRandom::new()
            .fill(&mut randomness)
            .map_err(|_| CredentialError::Randomness)?;
        let temporary = format!(".{}.tmp", URL_SAFE_NO_PAD.encode(randomness));
        let file = fs::openat(
            &directory,
            &temporary,
            OFlags::WRONLY | OFlags::CREATE | OFlags::EXCL | OFlags::CLOEXEC,
            FILE_MODE,
        )
        .map_err(io_error)?;

        let result = (|| {
            fs::fchmod(&file, FILE_MODE).map_err(io_error)?;
            let mut file = File::from(file);
            RecordFormat::serialize(record, &mut serde_json::Serializer::new(&mut file)).map_err(
                |_| CredentialError::Io(std::io::Error::other("could not write credential record")),
            )?;
            file.sync_all()?;
            fs::renameat(&directory, &temporary, &directory, record_name(&record.key))
                .map_err(io_error)?;
            fs::fsync(&directory).map_err(io_error)
        })();
        if result.is_err() {
            let _ = fs::unlinkat(&directory, &temporary, AtFlags::empty());
        }
        result
    }

    fn delete(&self, key: &CredentialKey) -> Result<(), CredentialError> {
        let Some(directory) = self.open_directory(false)? else {
            return Ok(());
        };
        match fs::unlinkat(&directory, record_name(key), AtFlags::empty()) {
            Ok(()) => fs::fsync(&directory).map_err(io_error),
            Err(Errno::NOENT) => Ok(()),
            Err(error) => Err(io_error(error)),
        }
    }
}

fn check_private_file(file: &OwnedFd) -> Result<(), CredentialError> {
    let stat = fs::fstat(file).map_err(io_error)?;
    // An atomic replacement can unlink the previous file while a reader holds it open.
    if stat.st_uid != geteuid().as_raw()
        || stat.st_nlink > 1
        || FileType::from_raw_mode(stat.st_mode) != FileType::RegularFile
        || !FILE_MODE.contains(Mode::from_raw_mode(stat.st_mode))
    {
        return Err(CredentialError::UnsafeStorage);
    }
    Ok(())
}

fn record_name(key: &CredentialKey) -> String {
    let mut digest = Context::new(&SHA256);
    for field in [&key.issuer, &key.client_id, &key.subject] {
        digest.update(&(field.len() as u64).to_be_bytes());
        digest.update(field.as_bytes());
    }
    format!("{}.json", URL_SAFE_NO_PAD.encode(digest.finish().as_ref()))
}

fn open_if_present(
    result: rustix::io::Result<OwnedFd>,
) -> Result<Option<OwnedFd>, CredentialError> {
    match result {
        Ok(fd) => Ok(Some(fd)),
        Err(Errno::NOENT) => Ok(None),
        Err(Errno::LOOP | Errno::NOTDIR) => Err(CredentialError::UnsafeStorage),
        Err(error) => Err(io_error(error)),
    }
}

fn io_error(error: Errno) -> CredentialError {
    CredentialError::Io(error.into())
}

// Keep serialization private so a credential record cannot be returned as an IPC payload.
#[derive(Serialize, Deserialize)]
#[serde(remote = "CredentialRecord")]
struct RecordFormat {
    key: CredentialKey,
    email: Option<String>,
    host_id: String,
    id_token: String,
    access_token: String,
    refresh_token: Option<String>,
    scopes: Vec<String>,
    expires_at: u64,
    saved_at: u64,
}
