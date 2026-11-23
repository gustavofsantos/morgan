//! The desktop WebView receives connection state and model metadata.

use morgan_agent::{agent::Model, responses::CHATGPT_USAGE_URL};
use serde::{Deserialize, Serialize};
use std::path::Path;

#[cfg(unix)]
use morgan_agent::{
    Error,
    agent::{Provider, ProviderError, ProviderErrorKind},
    chatgpt::{
        ChatGptConnection, ChatGptSignIn, ConnectionStatus, Revocation, SignInError, SignInRequest,
    },
    credentials::{CredentialKey, FileCredentialStore},
    responses::OpenAiResponses,
};

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(super) enum Action {
    Read,
    SignIn,
    EnablePlan,
    SignOut,
    Acknowledge,
    ManageUsage,
}

#[derive(Serialize)]
#[serde(rename_all = "snake_case")]
enum Status {
    #[cfg(unix)]
    SignedOut,
    #[cfg(unix)]
    PlanDisabled,
    #[cfg(unix)]
    Ready,
    #[cfg(unix)]
    Revoked,
    #[cfg(unix)]
    UsageLimit,
    #[cfg(unix)]
    Ineligible,
    Unavailable,
}

#[derive(Serialize)]
pub(super) struct ConnectionView {
    status: Status,
    email: Option<String>,
    connected: bool,
    models: Vec<Model>,
    message: Option<String>,
    usage: Option<UsageLink>,
    show_notice: bool,
}

#[derive(Serialize)]
struct UsageLink {
    label: &'static str,
    url: &'static str,
}

pub(super) struct Connections {
    #[cfg(unix)]
    path: std::path::PathBuf,
    #[cfg(unix)]
    store: FileCredentialStore,
    #[cfg(unix)]
    busy: tokio::sync::Mutex<()>,
}

impl Connections {
    pub(super) fn new(data_dir: &Path) -> Self {
        #[cfg(not(unix))]
        let _ = data_dir;
        Self {
            #[cfg(unix)]
            path: data_dir.join("chatgpt-connection.json"),
            #[cfg(unix)]
            store: FileCredentialStore::new(data_dir),
            #[cfg(unix)]
            busy: tokio::sync::Mutex::new(()),
        }
    }
}

#[tauri::command]
pub(super) async fn chatgpt_connection(
    state: tauri::State<'_, Connections>,
    action: Action,
) -> Result<Option<ConnectionView>, String> {
    if matches!(action, Action::ManageUsage) {
        open::that_detached(CHATGPT_USAGE_URL)
            .map_err(|_| "Could not open ChatGPT usage settings.".to_owned())?;
        return Ok(None);
    }
    #[cfg(unix)]
    return state.run(action).await;
    #[cfg(not(unix))]
    {
        let _ = state;
        Ok(Some(ConnectionView {
            status: Status::Unavailable,
            email: None,
            connected: false,
            models: Vec::new(),
            message: Some("ChatGPT connections are unavailable on this platform.".into()),
            usage: None,
            show_notice: false,
        }))
    }
}

#[cfg(unix)]
#[derive(Default, Deserialize, Serialize)]
struct Preferences {
    account: Option<CredentialKey>,
    notice_seen: bool,
    user_signed_out: bool,
}

#[cfg(unix)]
impl Connections {
    async fn run(&self, action: Action) -> Result<Option<ConnectionView>, String> {
        let _guard = self.busy.lock().await;
        let mut preferences = self.preferences()?;
        let mut message = None;
        match action {
            Action::Read => {}
            Action::SignIn | Action::EnablePlan => {
                let service = ChatGptSignIn::new(self.data_dir(), &self.store)
                    .map_err(|error| error.to_string())?;
                let request = match preferences.account.as_ref() {
                    Some(key) if matches!(action, Action::EnablePlan) => {
                        SignInRequest::EnablePlanUsage(key)
                    }
                    Some(key) => SignInRequest::Existing(key),
                    None => SignInRequest::NewAccount,
                };
                match service.sign_in(request).await {
                    Ok(account) => {
                        preferences.account = Some(account.key);
                        preferences.user_signed_out = false;
                        self.save(&preferences)?;
                    }
                    Err(SignInError::OAuth(Error::AuthorizationDenied)) => {
                        message = Some("ChatGPT authorization was declined.".into());
                    }
                    Err(error) => return Err(error.to_string()),
                }
            }
            Action::SignOut => {
                if let Some(key) = preferences.account.clone() {
                    let connection = ChatGptConnection::new(key, &self.store)
                        .map_err(|error| error.to_string())?;
                    if connection
                        .sign_out()
                        .await
                        .map_err(|error| error.to_string())?
                        == Revocation::Unconfirmed
                    {
                        message = Some("You signed out of Morgan. Check ChatGPT settings to confirm access was revoked.".into());
                    }
                    preferences.user_signed_out = true;
                    self.save(&preferences)?;
                }
            }
            Action::Acknowledge => {
                preferences.notice_seen = true;
                self.save(&preferences)?;
                return Ok(None);
            }
            Action::ManageUsage => unreachable!(),
        }
        let mut view = self.view(&preferences).await?;
        if message.is_some() {
            view.message = message;
        }
        Ok(Some(view))
    }

    async fn view(&self, preferences: &Preferences) -> Result<ConnectionView, String> {
        let mut view = ConnectionView {
            status: Status::SignedOut,
            email: None,
            connected: false,
            models: Vec::new(),
            message: None,
            usage: None,
            show_notice: false,
        };
        let Some(key) = preferences.account.clone() else {
            return Ok(view);
        };
        let connection =
            ChatGptConnection::new(key, &self.store).map_err(|error| error.to_string())?;
        let Some(account) = connection.account().map_err(|error| error.to_string())? else {
            view.status = Status::Revoked;
            return Ok(view);
        };
        view.email = account.email;
        view.connected = account.status != ConnectionStatus::SignedOut;
        match account.status {
            ConnectionStatus::SignedOut => {
                if !preferences.user_signed_out {
                    view.status = Status::Revoked;
                }
            }
            ConnectionStatus::PlanDisabled => view.status = Status::PlanDisabled,
            ConnectionStatus::Ready => {
                let provider =
                    OpenAiResponses::new(connection).map_err(|error| error.to_string())?;
                match provider.models().await {
                    Ok(models) => {
                        view.status = Status::Ready;
                        view.models = models;
                        view.usage = Some(plan_link(CHATGPT_USAGE_URL));
                        view.show_notice = !preferences.notice_seen;
                    }
                    Err(error) => {
                        view.status = match error.kind {
                            ProviderErrorKind::SignedOut => Status::Revoked,
                            ProviderErrorKind::PlanDisabled => Status::PlanDisabled,
                            ProviderErrorKind::UsageLimit => Status::UsageLimit,
                            ProviderErrorKind::NotEligible => Status::Ineligible,
                            _ => Status::Unavailable,
                        };
                        view.connected = !matches!(view.status, Status::Revoked);
                        view.usage = error
                            .usage_url
                            .as_deref()
                            .filter(|url| *url == CHATGPT_USAGE_URL)
                            .map(|_| plan_link(CHATGPT_USAGE_URL));
                        view.message = Some(error.message);
                    }
                }
            }
        }
        Ok(view)
    }

    fn data_dir(&self) -> &Path {
        self.path
            .parent()
            .expect("connection metadata lives in the data directory")
    }

    fn preferences(&self) -> Result<Preferences, String> {
        match std::fs::read(&self.path) {
            Ok(bytes) => serde_json::from_slice(&bytes)
                .map_err(|_| "Could not read connection settings.".into()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                Ok(Preferences::default())
            }
            Err(_) => Err("Could not read connection settings.".into()),
        }
    }

    fn save(&self, preferences: &Preferences) -> Result<(), String> {
        let failed = || "Could not save connection settings.".to_owned();
        let mut file = tempfile::NamedTempFile::new_in(self.data_dir()).map_err(|_| failed())?;
        serde_json::to_writer(&mut file, preferences).map_err(|_| failed())?;
        file.as_file().sync_all().map_err(|_| failed())?;
        file.persist(&self.path).map_err(|_| failed())?;
        Ok(())
    }
}

#[cfg(unix)]
fn plan_link(url: &'static str) -> UsageLink {
    UsageLink {
        label: "Using ChatGPT plan",
        url,
    }
}

/// Runs sessions against the selected ChatGPT connection. Built per run, so a sign-out or a
/// refreshed token is picked up by the next message.
#[cfg(unix)]
pub(super) struct ChatGptDriver {
    path: std::path::PathBuf,
    store: FileCredentialStore,
    /// Context windows by model id, from the model list; read once, the first time a run asks.
    windows: std::sync::Mutex<std::collections::HashMap<String, Option<u64>>>,
}

#[cfg(unix)]
impl ChatGptDriver {
    pub(super) fn new(data_dir: &Path) -> Self {
        Self {
            path: data_dir.join("chatgpt-connection.json"),
            store: FileCredentialStore::new(data_dir),
            windows: std::sync::Mutex::default(),
        }
    }

    fn known_window(&self, model: &str) -> Option<Option<u64>> {
        let windows = self
            .windows
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        windows.get(model).copied()
    }

    /// Lists the models and keeps each one's window. A failed list leaves nothing, so the next
    /// run asks again; that run does not compact.
    async fn list_windows(&self, model: &str) -> Option<u64> {
        let provider = OpenAiResponses::new(self.connection().ok()?).ok()?;
        let models = provider.models().await.ok()?;
        let mut windows = self
            .windows
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        for listed in models {
            windows.insert(listed.id, listed.capabilities.context_window);
        }
        windows.get(model).copied().flatten()
    }
}

#[cfg(unix)]
fn failure(kind: ProviderErrorKind, message: &str) -> ProviderError {
    ProviderError {
        kind,
        ..ProviderError::new(message)
    }
}

#[cfg(unix)]
impl ChatGptDriver {
    fn connection(&self) -> Result<ChatGptConnection<'_>, ProviderError> {
        let signed_out = || {
            failure(
                ProviderErrorKind::SignedOut,
                "Sign in with ChatGPT in Settings to run a session.",
            )
        };
        let key = std::fs::read(&self.path)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<Preferences>(&bytes).ok())
            .and_then(|preferences| preferences.account)
            .ok_or_else(signed_out)?;
        let connection = ChatGptConnection::new(key, &self.store)
            .map_err(|error| ProviderError::new(error.to_string()))?;
        match connection.account() {
            Ok(Some(account)) => match account.status {
                ConnectionStatus::Ready => Ok(connection),
                ConnectionStatus::PlanDisabled => Err(failure(
                    ProviderErrorKind::PlanDisabled,
                    "ChatGPT plan usage is off. Enable it in Settings.",
                )),
                ConnectionStatus::SignedOut => Err(signed_out()),
            },
            Ok(None) => Err(signed_out()),
            Err(error) => Err(ProviderError::new(error.to_string())),
        }
    }
}

#[cfg(unix)]
impl super::runs::RunDriver for ChatGptDriver {
    fn check(&self) -> Result<(), ProviderError> {
        self.connection().map(drop)
    }

    fn default_model(&self) -> futures_util::future::BoxFuture<'_, Result<String, ProviderError>> {
        Box::pin(async move {
            let provider = OpenAiResponses::new(self.connection()?)
                .map_err(|error| ProviderError::new(error.to_string()))?;
            let model = provider.models().await?.into_iter().next().ok_or_else(|| {
                failure(
                    ProviderErrorKind::NotEligible,
                    "This ChatGPT account lists no models.",
                )
            })?;
            Ok(model.id)
        })
    }

    fn provider(
        &self,
        _: Option<&morgan_agent::agent::Prompt>,
    ) -> Result<Box<dyn Provider + '_>, ProviderError> {
        let provider = OpenAiResponses::new(self.connection()?)
            .map_err(|error| ProviderError::new(error.to_string()))?;
        Ok(Box::new(provider))
    }

    fn context_window(&self, model: &str) -> futures_util::future::BoxFuture<'_, Option<u64>> {
        let model = model.to_owned();
        Box::pin(async move {
            match self.known_window(&model) {
                Some(window) => window,
                None => self.list_windows(&model).await,
            }
        })
    }
}
