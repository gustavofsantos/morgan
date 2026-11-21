//! Sign in with ChatGPT using the public loopback and PKCE flow.

use axum::{
    Router,
    extract::{Query, State, rejection::QueryRejection},
    http::{StatusCode, header},
    routing::get,
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use jsonwebtoken::{Algorithm, DecodingKey, Validation, decode, decode_header, jwk::JwkSet};
use reqwest::{Client, Url};
use ring::{
    digest::{SHA256, digest},
    rand::{SecureRandom, SystemRandom},
};
use serde::Deserialize;
use std::{
    sync::{Arc, Mutex},
    time::{Duration, SystemTime},
};
use tokio::{net::TcpListener, sync::oneshot, time::timeout};

use crate::{Error, client, credentials::Credential, success, transport};

mod connection;
pub use connection::{
    ChatGptConnection, ConnectionAccount, ConnectionError, ConnectionStatus, Revocation,
};

mod sign_in;
pub use sign_in::{
    ChatGptSignIn, PlanUsage, SignInError, SignInRequest, SignedInAccount, load_or_create_host_id,
};

const ISSUER: &str = "https://auth.openai.com";
const AUTHORIZE: &str = "https://auth.openai.com/api/accounts/authorize";
const TOKEN: &str = "https://auth.openai.com/api/accounts/oauth/token";
const JWKS: &str = "https://auth.openai.com/.well-known/jwks.json";
const RESOURCE: &str = "https://api.openai.com/v1";
const SCOPES: &str =
    "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
const PLAN_SCOPE: &str = "chatgpt.tokens.use.direct";
const DYNAMIC_CLIENT: &str = "dynamic_agent_client";
const CALLBACK_PATH: &str = "/auth/callback";

#[derive(Clone)]
pub struct Registration {
    pub client_id: String,
    pub subject: String,
}

pub struct Session {
    registration: Registration,
    email: Option<String>,
    id_token: String,
    tokens: Tokens,
    scopes: String,
    received_at: SystemTime,
}

impl Session {
    pub fn registration(&self) -> &Registration {
        &self.registration
    }

    pub fn scopes(&self) -> impl Iterator<Item = &str> {
        self.scopes.split_ascii_whitespace()
    }

    pub fn expires_at(&self) -> Option<SystemTime> {
        self.received_at
            .checked_add(Duration::from_secs(self.tokens.expires_in))
    }

    pub fn access_token(&self) -> Result<&str, Error> {
        if self.has_plan_usage() {
            Ok(&self.tokens.access_token)
        } else {
            Err(Error::Protocol("ChatGPT plan usage was not granted"))
        }
    }

    fn has_plan_usage(&self) -> bool {
        self.scopes().any(|scope| scope == PLAN_SCOPE)
    }
}

impl Credential for Session {
    fn access_token(&self) -> Result<&str, Error> {
        Session::access_token(self)
    }
}

#[derive(Deserialize)]
struct Tokens {
    access_token: String,
    token_type: String,
    expires_in: u64,
    #[serde(default)]
    refresh_token: Option<String>,
    #[serde(default)]
    id_token: Option<String>,
    #[serde(default)]
    scope: Option<String>,
}

#[derive(Deserialize)]
struct Identity {
    sub: String,
    nonce: String,
    email: Option<String>,
}

pub struct ChatGptOAuth {
    http: Client,
    token_url: String,
    jwks_url: String,
}

impl ChatGptOAuth {
    pub fn new() -> Result<Self, Error> {
        Ok(Self {
            http: client()?,
            token_url: TOKEN.into(),
            jwks_url: JWKS.into(),
        })
    }

    /// Bind the loopback listener before the caller opens the authorization URL.
    /// Supply the same opaque host ID on each launch of the installation.
    pub async fn begin(
        &self,
        host_id: &str,
        registration: Option<&Registration>,
    ) -> Result<SignIn, Error> {
        self.begin_authorization(host_id, registration, false).await
    }

    async fn begin_authorization(
        &self,
        host_id: &str,
        registration: Option<&Registration>,
        request_consent: bool,
    ) -> Result<SignIn, Error> {
        let listener = TcpListener::bind(("127.0.0.1", 0)).await?;
        let redirect_uri = format!("http://{}{}", listener.local_addr()?, CALLBACK_PATH);
        let state = random_url_safe()?;
        let nonce = random_url_safe()?;
        let verifier = random_url_safe()?;
        let challenge = URL_SAFE_NO_PAD.encode(digest(&SHA256, verifier.as_bytes()).as_ref());
        let mut url = Url::parse(AUTHORIZE).expect("static authorization URL");
        url.query_pairs_mut().extend_pairs([
            (
                "client_id",
                registration.map_or(DYNAMIC_CLIENT, |r| r.client_id.as_str()),
            ),
            ("ext_agent_host_id", host_id),
            ("response_type", "code"),
            ("redirect_uri", &redirect_uri),
            ("scope", SCOPES),
            ("resource", RESOURCE),
            ("state", &state),
            ("nonce", &nonce),
            ("code_challenge_method", "S256"),
            ("code_challenge", &challenge),
        ]);
        if registration.is_none() {
            url.query_pairs_mut()
                .append_pair("agent_name_hint", "Morgan");
        } else if request_consent {
            url.query_pairs_mut().append_pair("prompt", "consent");
        }
        Ok(SignIn {
            listener,
            url,
            redirect_uri,
            state,
            nonce,
            verifier,
            registration: registration.cloned(),
        })
    }

    pub async fn finish(&self, sign_in: SignIn) -> Result<Session, Error> {
        let callback = receive_callback(sign_in.listener, sign_in.state).await?;
        let (client_id, code) = exchange_parameters(callback, &sign_in.registration)?;
        let mut tokens = self
            .exchange(&[
                ("grant_type", "authorization_code"),
                ("client_id", &client_id),
                ("code", &code),
                ("code_verifier", &sign_in.verifier),
                ("redirect_uri", &sign_in.redirect_uri),
                ("resource", RESOURCE),
            ])
            .await?;
        let received_at = SystemTime::now();
        let id_token = tokens
            .id_token
            .take()
            .ok_or(Error::Protocol("Missing ID token"))?;
        let keys = success(
            self.http
                .get(&self.jwks_url)
                .send()
                .await
                .map_err(transport)?,
        )
        .await?
        .json::<JwkSet>()
        .await
        .map_err(transport)?;
        let identity = verify_identity(&id_token, &keys, &client_id, &sign_in.nonce)?;
        if sign_in
            .registration
            .is_some_and(|r| r.subject != identity.sub)
        {
            return Err(Error::Protocol(
                "Signed-in account differs from the selected account",
            ));
        }
        let scopes = tokens.scope.take().unwrap_or_default();
        Ok(Session {
            registration: Registration {
                client_id,
                subject: identity.sub,
            },
            email: identity.email,
            id_token,
            tokens,
            scopes,
            received_at,
        })
    }

    /// Renew in place and report whether OpenAI rotated the refresh token.
    /// Callers should keep a single owner for each renewable session.
    pub async fn refresh(&self, session: &mut Session) -> Result<bool, Error> {
        let previous = session
            .tokens
            .refresh_token
            .as_deref()
            .ok_or(Error::Protocol("Missing refresh token"))?;
        let mut renewed = self
            .refresh_tokens(&session.registration.client_id, previous)
            .await?;
        let rotated = renewed
            .refresh_token
            .as_deref()
            .is_some_and(|next| next != previous);
        if renewed.refresh_token.is_none() {
            renewed.refresh_token = session.tokens.refresh_token.take();
        }
        if let Some(scopes) = renewed.scope.take() {
            session.scopes = scopes;
        }
        // Refresh does not use a new OIDC nonce. Keep the verified registration.
        renewed.id_token = None;
        session.tokens = renewed;
        session.received_at = SystemTime::now();
        Ok(rotated)
    }

    async fn refresh_tokens(&self, client_id: &str, previous: &str) -> Result<Tokens, Error> {
        self.exchange(&[
            ("grant_type", "refresh_token"),
            ("client_id", client_id),
            ("refresh_token", previous),
            ("resource", RESOURCE),
        ])
        .await
    }

    async fn exchange(&self, form: &[(&str, &str)]) -> Result<Tokens, Error> {
        let response = self
            .http
            .post(&self.token_url)
            .form(form)
            .send()
            .await
            .map_err(transport)?;
        let tokens = success(response)
            .await?
            .json::<Tokens>()
            .await
            .map_err(transport)?;
        if !tokens.token_type.eq_ignore_ascii_case("bearer") || tokens.access_token.is_empty() {
            return Err(Error::Protocol("Invalid OAuth bearer token response"));
        }
        Ok(tokens)
    }
}

pub struct SignIn {
    listener: TcpListener,
    url: Url,
    redirect_uri: String,
    state: String,
    nonce: String,
    verifier: String,
    registration: Option<Registration>,
}

impl SignIn {
    pub fn authorization_url(&self) -> &Url {
        &self.url
    }
}

fn random_url_safe() -> Result<String, Error> {
    let mut bytes = [0; 32];
    SystemRandom::new()
        .fill(&mut bytes)
        .map_err(|_| Error::Protocol("Could not generate OAuth randomness"))?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

fn verify_identity(
    token: &str,
    keys: &JwkSet,
    audience: &str,
    nonce: &str,
) -> Result<Identity, Error> {
    let invalid = || Error::Protocol("ID token validation failed");
    let header = decode_header(token).map_err(|_| invalid())?;
    let key = header
        .kid
        .as_deref()
        .and_then(|id| keys.find(id))
        .ok_or_else(invalid)?;
    let key = DecodingKey::from_jwk(key).map_err(|_| invalid())?;
    let mut validation = Validation::new(Algorithm::RS256);
    validation.set_issuer(&[ISSUER]);
    validation.set_audience(&[audience]);
    validation.set_required_spec_claims(&["exp", "iss", "aud", "sub"]);
    let identity = decode::<Identity>(token, &key, &validation)
        .map_err(|_| invalid())?
        .claims;
    if identity.nonce != nonce || identity.sub.is_empty() {
        return Err(invalid());
    }
    Ok(identity)
}

#[derive(Deserialize)]
struct Callback {
    state: String,
    code: Option<String>,
    client_id: Option<String>,
    error: Option<String>,
}

fn exchange_parameters(
    callback: Callback,
    registration: &Option<Registration>,
) -> Result<(String, String), Error> {
    match callback.error.as_deref() {
        Some("access_denied") => return Err(Error::AuthorizationDenied),
        Some(_) => return Err(Error::Protocol("ChatGPT authorization failed")),
        None => {}
    }
    let client_id = match (registration, callback.client_id) {
        (Some(saved), Some(id)) if saved.client_id != id => {
            return Err(Error::Protocol(
                "OAuth callback returned a different client ID",
            ));
        }
        (Some(saved), _) => saved.client_id.clone(),
        (None, Some(id)) => id,
        (None, None) => {
            return Err(Error::Protocol(
                "OAuth callback omitted the issued client ID",
            ));
        }
    };
    if client_id.is_empty() || client_id == DYNAMIC_CLIENT {
        return Err(Error::Protocol("Invalid issued client ID"));
    }
    let code = callback
        .code
        .filter(|code| !code.is_empty())
        .ok_or(Error::Protocol(
            "OAuth callback omitted the authorization code",
        ))?;
    Ok((client_id, code))
}

#[derive(Clone)]
struct CallbackState {
    expected: String,
    sender: Arc<Mutex<Option<oneshot::Sender<Callback>>>>,
}

async fn callback(
    State(state): State<CallbackState>,
    query: Result<Query<Callback>, QueryRejection>,
) -> (
    StatusCode,
    [(header::HeaderName, &'static str); 2],
    &'static str,
) {
    let headers = [
        (header::CACHE_CONTROL, "no-store"),
        (header::REFERRER_POLICY, "no-referrer"),
    ];
    if let Ok(Query(query)) = query
        && query.state == state.expected
        && let Some(sender) = state.sender.lock().expect("callback sender mutex").take()
    {
        let _ = sender.send(query);
        return (
            StatusCode::OK,
            headers,
            "You can close this tab and return to Morgan.",
        );
    }
    (
        StatusCode::BAD_REQUEST,
        headers,
        "Invalid or expired Morgan sign-in request.",
    )
}

async fn receive_callback(listener: TcpListener, expected: String) -> Result<Callback, Error> {
    let (sender, receiver) = oneshot::channel();
    let (shutdown, stop) = oneshot::channel();
    let app = Router::new()
        .route(CALLBACK_PATH, get(callback))
        .with_state(CallbackState {
            expected,
            sender: Arc::new(Mutex::new(Some(sender))),
        });
    let server = axum::serve(listener, app).with_graceful_shutdown(async {
        let _ = stop.await;
    });
    let mut server = std::pin::pin!(std::future::IntoFuture::into_future(server));
    let result = tokio::select! {
        result = timeout(Duration::from_secs(180), receiver) => result,
        result = &mut server => {
            result?;
            return Err(Error::Protocol("OAuth callback listener stopped"));
        }
    };
    let _ = shutdown.send(());
    // Flush the browser's response without letting an idle local socket delay sign-in.
    let _ = timeout(Duration::from_secs(1), server).await;
    result
        .map_err(|_| Error::Protocol("Timed out waiting for ChatGPT authorization"))?
        .map_err(|_| Error::Protocol("OAuth callback listener stopped"))
}

#[cfg(test)]
#[path = "chatgpt_tests.rs"]
mod tests;
