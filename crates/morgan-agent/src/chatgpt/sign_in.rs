use super::{ChatGptOAuth, DYNAMIC_CLIENT, ISSUER, Registration, Session};
use crate::{
    Error,
    credentials::{CredentialError, CredentialKey, CredentialRecord, CredentialStore},
};
use reqwest::Url;
use serde::Serialize;
use std::{
    fs,
    io::{self, Write},
    path::{Path, PathBuf},
    time::UNIX_EPOCH,
};
use uuid::Uuid;

const HOST_ID_FILE: &str = "chatgpt-host-id";

pub enum SignInRequest<'a> {
    NewAccount,
    Existing(&'a CredentialKey),
    EnablePlanUsage(&'a CredentialKey),
}

/// Account metadata suitable for the app UI.
#[derive(Serialize)]
pub struct SignedInAccount {
    pub key: CredentialKey,
    pub email: Option<String>,
    pub plan_usage: PlanUsage,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum PlanUsage {
    Enabled,
    Disabled,
}

#[derive(Debug, thiserror::Error)]
pub enum SignInError {
    #[error(transparent)]
    OAuth(#[from] Error),
    #[error(transparent)]
    Store(#[from] CredentialError),
    #[error("could not open the system browser for ChatGPT sign-in")]
    Browser,
    #[error("the saved ChatGPT host ID is invalid")]
    InvalidHostId,
    #[error("the selected ChatGPT registration is invalid")]
    InvalidRegistration,
    #[error("could not access the ChatGPT host ID")]
    HostIdIo(#[from] io::Error),
}

/// Runs user-initiated sign-in and saves the session before returning account metadata.
pub struct ChatGptSignIn<'a> {
    data_dir: PathBuf,
    oauth: ChatGptOAuth,
    store: &'a dyn CredentialStore,
}

impl<'a> ChatGptSignIn<'a> {
    pub fn new(
        data_dir: impl Into<PathBuf>,
        store: &'a dyn CredentialStore,
    ) -> Result<Self, SignInError> {
        Ok(Self {
            data_dir: data_dir.into(),
            oauth: ChatGptOAuth::new()?,
            store,
        })
    }

    pub async fn sign_in(
        &self,
        request: SignInRequest<'_>,
    ) -> Result<SignedInAccount, SignInError> {
        self.sign_in_with_browser(request, |url| open::that_detached(url.as_str()))
            .await
    }

    async fn sign_in_with_browser(
        &self,
        request: SignInRequest<'_>,
        open_browser: impl FnOnce(&Url) -> io::Result<()>,
    ) -> Result<SignedInAccount, SignInError> {
        let request_consent = matches!(request, SignInRequest::EnablePlanUsage(_));
        let registration = match request {
            SignInRequest::NewAccount => None,
            SignInRequest::Existing(key) | SignInRequest::EnablePlanUsage(key) => {
                if key.issuer != ISSUER
                    || key.subject.is_empty()
                    || key.client_id.is_empty()
                    || key.client_id == DYNAMIC_CLIENT
                {
                    return Err(SignInError::InvalidRegistration);
                }
                Some(Registration {
                    client_id: key.client_id.clone(),
                    subject: key.subject.clone(),
                })
            }
        };

        let host_id = load_or_create_host_id(&self.data_dir.join(HOST_ID_FILE))?;
        let pending = self
            .oauth
            .begin_authorization(&host_id, registration.as_ref(), request_consent)
            .await?;
        open_browser(pending.authorization_url()).map_err(|_| SignInError::Browser)?;
        let session = self.oauth.finish(pending).await?;
        let plan_usage = if session.has_plan_usage() {
            PlanUsage::Enabled
        } else {
            PlanUsage::Disabled
        };
        let record = credential_record(session, host_id)?;
        let _lock = super::connection::lock_record(self.store, &record.key).await?;
        self.store.put(&record)?;
        Ok(SignedInAccount {
            key: record.key,
            email: record.email,
            plan_usage,
        })
    }
}

fn credential_record(session: Session, host_id: String) -> Result<CredentialRecord, Error> {
    let invalid_time = |_| Error::Protocol("Could not determine OAuth credential timing");
    let saved_at = session
        .received_at
        .duration_since(UNIX_EPOCH)
        .map_err(invalid_time)?
        .as_secs();
    let expires_at = saved_at
        .checked_add(session.tokens.expires_in)
        .ok_or(Error::Protocol("Invalid OAuth credential expiry"))?;
    let scopes = session.scopes().map(str::to_owned).collect();
    Ok(CredentialRecord {
        key: CredentialKey {
            issuer: ISSUER.into(),
            client_id: session.registration.client_id,
            subject: session.registration.subject,
        },
        email: session.email,
        host_id,
        id_token: session.id_token,
        access_token: session.tokens.access_token,
        refresh_token: session.tokens.refresh_token,
        scopes,
        expires_at,
        saved_at,
    })
}

/// Load the installation ID or create it before a browser sign-in starts.
pub fn load_or_create_host_id(path: &Path) -> Result<String, SignInError> {
    match fs::read_to_string(path) {
        Ok(value) => return parse_host_id(&value),
        Err(error) if error.kind() == io::ErrorKind::NotFound => {}
        Err(error) => return Err(error.into()),
    }
    let parent = path
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    fs::create_dir_all(parent)?;
    let host_id = format!("urn:uuid:{}", Uuid::new_v4());
    let mut temporary = tempfile::NamedTempFile::new_in(parent)?;
    writeln!(temporary, "{host_id}")?;
    temporary.as_file().sync_all()?;
    match temporary.persist_noclobber(path) {
        Ok(_) => {
            #[cfg(unix)]
            fs::File::open(parent)?.sync_all()?;
            Ok(host_id)
        }
        Err(error) if error.error.kind() == io::ErrorKind::AlreadyExists => {
            parse_host_id(&fs::read_to_string(path)?)
        }
        Err(error) => Err(error.error.into()),
    }
}

fn parse_host_id(value: &str) -> Result<String, SignInError> {
    let value = value.trim();
    let id = value
        .strip_prefix("urn:uuid:")
        .and_then(|id| Uuid::parse_str(id).ok());
    if id.is_some_and(|id| id.get_version_num() == 4) {
        Ok(value.to_owned())
    } else {
        Err(SignInError::InvalidHostId)
    }
}

#[cfg(all(test, unix))]
#[path = "sign_in_tests.rs"]
mod tests;
