//! Local credential storage for the Rust application process.

use serde::{Deserialize, Serialize};
use thiserror::Error;

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CredentialKey {
    pub issuer: String,
    pub client_id: String,
    pub subject: String,
}

/// The tokens remain in Rust. The file backend owns the persistence format.
#[derive(Clone)]
pub struct CredentialRecord {
    pub key: CredentialKey,
    pub email: Option<String>,
    pub host_id: String,
    pub id_token: String,
    pub access_token: String,
    pub refresh_token: Option<String>,
    pub scopes: Vec<String>,
    /// Seconds since the Unix epoch.
    pub expires_at: u64,
    /// Seconds since the Unix epoch.
    pub saved_at: u64,
}

/// Rust-side bearer credential for an inference provider.
pub trait Credential: Send + Sync {
    fn access_token(&self) -> Result<&str, crate::Error>;
}

/// Holds an exclusive registration lock until dropped.
pub type CredentialLock = Box<dyn Send>;

pub trait CredentialStore: Send + Sync {
    /// A busy lock returns `None`. Implementations sharing storage across processes
    /// must synchronize across those processes.
    fn try_lock(&self, key: &CredentialKey) -> Result<Option<CredentialLock>, CredentialError>;
    fn get(&self, key: &CredentialKey) -> Result<Option<CredentialRecord>, CredentialError>;
    fn put(&self, record: &CredentialRecord) -> Result<(), CredentialError>;
    fn delete(&self, key: &CredentialKey) -> Result<(), CredentialError>;
}

#[derive(Debug, Error)]
pub enum CredentialError {
    #[error("could not access the credential store")]
    Io(#[from] std::io::Error),
    #[error("credential storage has an unsafe owner, mode or file type")]
    UnsafeStorage,
    #[error("the credential record is invalid")]
    InvalidRecord,
    #[error("could not generate a temporary credential file name")]
    Randomness,
}

#[cfg(unix)]
mod unix;
#[cfg(unix)]
pub use unix::FileCredentialStore;
