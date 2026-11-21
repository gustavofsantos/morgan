use super::{ChatGptOAuth, ISSUER, PLAN_SCOPE};
use crate::{
    Error,
    credentials::{
        CredentialError, CredentialKey, CredentialLock, CredentialRecord, CredentialStore,
    },
    success, transport,
};
use futures_util::future::BoxFuture;
use reqwest::{StatusCode, Url};
use serde::{Deserialize, Serialize};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::time::sleep;

const DISCOVERY: &str = "https://auth.openai.com/.well-known/openid-configuration";
const REFRESH_MARGIN: u64 = 60;
const BACKOFF: [Duration; 2] = [Duration::from_millis(100), Duration::from_millis(250)];

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ConnectionStatus {
    SignedOut,
    PlanDisabled,
    Ready,
}

#[derive(Serialize)]
pub struct ConnectionAccount {
    pub key: CredentialKey,
    pub email: Option<String>,
    pub status: ConnectionStatus,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Revocation {
    Confirmed,
    Unconfirmed,
}

#[derive(Debug, thiserror::Error)]
pub enum ConnectionError {
    #[error(transparent)]
    Store(#[from] CredentialError),
    #[error(transparent)]
    Request(Error),
    #[error(transparent)]
    Refresh(Error),
    #[error("Sign in again to reconnect this ChatGPT account.")]
    SignedOut,
    #[error("Enable ChatGPT plan usage for this account.")]
    PlanDisabled,
}

/// App-side session lifecycle for one ChatGPT registration.
pub struct ChatGptConnection<'a> {
    key: CredentialKey,
    store: &'a dyn CredentialStore,
    oauth: ChatGptOAuth,
    discovery: Url,
}

impl<'a> ChatGptConnection<'a> {
    pub fn new(key: CredentialKey, store: &'a dyn CredentialStore) -> Result<Self, Error> {
        Ok(Self {
            key,
            store,
            oauth: ChatGptOAuth::new()?,
            discovery: Url::parse(DISCOVERY).expect("static OpenID discovery URL"),
        })
    }

    pub(crate) fn key(&self) -> &CredentialKey {
        &self.key
    }

    pub fn account(&self) -> Result<Option<ConnectionAccount>, CredentialError> {
        Ok(self.store.get(&self.key)?.map(|record| ConnectionAccount {
            status: connection_status(&record),
            key: record.key,
            email: record.email,
        }))
    }

    /// Retry one HTTP 401 before the response starts. The returned body is owned by the caller.
    pub async fn request<'request, T>(
        &self,
        mut send: impl FnMut(String) -> BoxFuture<'request, Result<T, Error>> + Send,
    ) -> Result<T, ConnectionError> {
        let access = self.access_token(None).await?;
        match send(access.clone()).await {
            Err(Error::Http {
                status: StatusCode::UNAUTHORIZED,
                ..
            }) => {
                let renewed = self.access_token(Some(&access)).await?;
                send(renewed).await.map_err(ConnectionError::Request)
            }
            result => result.map_err(ConnectionError::Request),
        }
    }

    async fn access_token(&self, rejected: Option<&str>) -> Result<String, ConnectionError> {
        let _lock = lock_record(self.store, &self.key).await?;
        let mut record = self
            .store
            .get(&self.key)?
            .ok_or(ConnectionError::SignedOut)?;
        ensure_ready(&record)?;
        let now = timestamp().map_err(ConnectionError::Refresh)?;
        if rejected == Some(record.access_token.as_str())
            || record.expires_at <= now.saturating_add(REFRESH_MARGIN)
        {
            self.refresh_record(&mut record).await?;
            ensure_ready(&record)?;
        }
        Ok(record.access_token)
    }

    async fn refresh_record(&self, record: &mut CredentialRecord) -> Result<(), ConnectionError> {
        let Some(previous) = record.refresh_token.as_deref() else {
            self.clear_tokens(record)?;
            return Err(ConnectionError::SignedOut);
        };
        let client_id = record.key.client_id.as_str();
        match retry_transient(move || self.oauth.refresh_tokens(client_id, previous)).await {
            Ok(renewed) => {
                let now = timestamp().map_err(ConnectionError::Refresh)?;
                record.expires_at = now.checked_add(renewed.expires_in).ok_or_else(|| {
                    ConnectionError::Refresh(Error::Protocol("Invalid OAuth credential expiry"))
                })?;
                record.saved_at = now;
                record.access_token = renewed.access_token;
                if let Some(refresh_token) = renewed.refresh_token {
                    record.refresh_token = Some(refresh_token);
                }
                if let Some(scopes) = renewed.scope {
                    record.scopes = scopes.split_ascii_whitespace().map(str::to_owned).collect();
                }
                self.store.put(record)?;
                Ok(())
            }
            Err(error) if terminal_refresh(&error) => {
                self.clear_tokens(record)?;
                Err(ConnectionError::SignedOut)
            }
            Err(error) => Err(ConnectionError::Refresh(error)),
        }
    }

    pub async fn sign_out(&self) -> Result<Revocation, ConnectionError> {
        let _lock = lock_record(self.store, &self.key).await?;
        let mut record = self
            .store
            .get(&self.key)?
            .ok_or(ConnectionError::SignedOut)?;
        let client_id = record.key.client_id.as_str();
        let revocation = match record.refresh_token.as_deref() {
            Some(token)
                if retry_transient(move || self.revoke(client_id, token))
                    .await
                    .is_err() =>
            {
                Revocation::Unconfirmed
            }
            _ => Revocation::Confirmed,
        };
        self.clear_tokens(&mut record)?;
        Ok(revocation)
    }

    fn clear_tokens(&self, record: &mut CredentialRecord) -> Result<(), CredentialError> {
        record.id_token.clear();
        record.access_token.clear();
        record.refresh_token = None;
        record.scopes.clear();
        record.expires_at = 0;
        self.store.put(record)
    }

    async fn revoke(&self, client_id: &str, token: &str) -> Result<(), Error> {
        let response = self
            .oauth
            .http
            .get(self.discovery.clone())
            .send()
            .await
            .map_err(transport)?;
        let metadata = success(response)
            .await?
            .json::<Metadata>()
            .await
            .map_err(transport)?;
        let endpoint = Url::parse(&metadata.revocation_endpoint)
            .map_err(|_| Error::Protocol("Invalid OAuth revocation endpoint"))?;
        if metadata.issuer != ISSUER
            || endpoint.origin() != self.discovery.origin()
            || !endpoint.username().is_empty()
            || endpoint.password().is_some()
        {
            return Err(Error::Protocol("Invalid OAuth revocation endpoint"));
        }
        let response = self
            .oauth
            .http
            .post(endpoint)
            .form(&[
                ("token", token),
                ("token_type_hint", "refresh_token"),
                ("client_id", client_id),
            ])
            .send()
            .await
            .map_err(transport)?;
        success(response).await?;
        Ok(())
    }
}

#[derive(Deserialize)]
struct Metadata {
    issuer: String,
    revocation_endpoint: String,
}

pub(super) async fn lock_record(
    store: &dyn CredentialStore,
    key: &CredentialKey,
) -> Result<CredentialLock, CredentialError> {
    loop {
        if let Some(lock) = store.try_lock(key)? {
            return Ok(lock);
        }
        sleep(Duration::from_millis(25)).await;
    }
}

fn connection_status(record: &CredentialRecord) -> ConnectionStatus {
    if record.access_token.is_empty() {
        ConnectionStatus::SignedOut
    } else if record.scopes.iter().any(|scope| scope == PLAN_SCOPE) {
        ConnectionStatus::Ready
    } else {
        ConnectionStatus::PlanDisabled
    }
}

fn ensure_ready(record: &CredentialRecord) -> Result<(), ConnectionError> {
    match connection_status(record) {
        ConnectionStatus::SignedOut => Err(ConnectionError::SignedOut),
        ConnectionStatus::PlanDisabled => Err(ConnectionError::PlanDisabled),
        ConnectionStatus::Ready => Ok(()),
    }
}

fn timestamp() -> Result<u64, Error> {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .map_err(|_| Error::Protocol("Could not determine OAuth credential timing"))
}

fn terminal_refresh(error: &Error) -> bool {
    matches!(error, Error::Http { code: Some(code), .. } if matches!(code.as_str(),
        "invalid_grant" | "invalid_refresh_token" | "token_expired" | "refresh_token_expired"
        | "refresh_token_invalidated" | "refresh_token_reused"
    ))
}

async fn retry_transient<T, F>(mut action: impl FnMut() -> F + Send) -> Result<T, Error>
where
    F: Future<Output = Result<T, Error>> + Send,
{
    for delay in BACKOFF {
        match action().await {
            Err(Error::Http { status, .. }) if status.is_server_error() => {}
            Err(Error::Transport(error)) if !error.is_decode() => {}
            result => return result,
        }
        sleep(delay).await;
    }
    action().await
}

#[cfg(all(test, unix))]
#[path = "connection_tests.rs"]
mod tests;
