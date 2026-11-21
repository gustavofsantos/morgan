use super::*;
use crate::{
    chatgpt::{AUTHORIZE, RESOURCE, SCOPES},
    credentials::FileCredentialStore,
};
use aws_lc_rs::{
    rand::SystemRandom,
    rsa::{KeyPair, KeySize},
    signature::{KeyPair as _, RSA_PKCS1_SHA256},
};
use axum::{
    Router,
    body::Bytes,
    http::header,
    routing::{get, post},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use reqwest::Client;
use ring::digest::{SHA256, digest};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    sync::{
        Arc, Mutex,
        atomic::{AtomicUsize, Ordering},
    },
};
use tokio::{net::TcpListener, task::JoinHandle};

const CLIENT_ID: &str = "oaiapp_mock";
const SUBJECT: &str = "mock-account";
const EMAIL: &str = "fixture@example.invalid";
const IDENTITY_SCOPES: &str = "openid profile email";

#[derive(Clone, Copy)]
struct Grant {
    subject: &'static str,
    scope: Option<&'static str>,
    generation: u8,
}

enum Reply {
    New(Grant),
    Returning(Grant),
    Declined,
    DifferentClient,
}

struct Exchange {
    nonce: String,
    redirect: String,
    challenge: String,
    grant: Grant,
}

struct MockAuthorization {
    token_url: String,
    jwks_url: String,
    http: Client,
    pending: Arc<Mutex<Option<Exchange>>>,
    exchanges: Arc<AtomicUsize>,
    server: JoinHandle<()>,
}

impl MockAuthorization {
    async fn start() -> Self {
        let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let key = Arc::new(KeyPair::generate(KeySize::Rsa2048).unwrap());
        let public = key.public_key();
        let jwks = json!({"keys":[{
            "kty":"RSA", "alg":"RS256", "kid":"mock-key", "use":"sig",
            "n":URL_SAFE_NO_PAD.encode(public.modulus().big_endian_without_leading_zero()),
            "e":URL_SAFE_NO_PAD.encode(public.exponent().big_endian_without_leading_zero()),
        }]});
        let pending = Arc::new(Mutex::<Option<Exchange>>::new(None));
        let exchanges = Arc::new(AtomicUsize::new(0));
        let token_pending = Arc::clone(&pending);
        let token_exchanges = Arc::clone(&exchanges);
        let routes = Router::new()
            .route("/jwks", get(move || async move { json_reply(jwks) }))
            .route("/token", post(move |body: Bytes| {
                let pending = Arc::clone(&token_pending);
                let exchanges = Arc::clone(&token_exchanges);
                let key = Arc::clone(&key);
                async move {
                    exchanges.fetch_add(1, Ordering::SeqCst);
                    let exchange = pending.lock().unwrap().take().unwrap();
                    let values: HashMap<_, _> =
                        Url::parse(&format!("http://localhost/?{}", std::str::from_utf8(&body).unwrap()))
                            .unwrap().query_pairs().into_owned().collect();
                    assert_eq!(values["grant_type"], "authorization_code");
                    assert_eq!(values["code"], "mock-authorization-code");
                    assert_eq!(values["client_id"], CLIENT_ID);
                    assert_eq!(values["resource"], RESOURCE);
                    assert_eq!(values["redirect_uri"], exchange.redirect);
                    assert_eq!(
                        URL_SAFE_NO_PAD.encode(digest(&SHA256, values["code_verifier"].as_bytes()).as_ref()),
                        exchange.challenge
                    );
                    let mut body = json!({
                        "token_type":"Bearer", "expires_in":3600,
                        "id_token": signed_id_token(&key, &exchange),
                        "access_token": format!("fixture-access-{}", exchange.grant.generation),
                        "refresh_token": format!("fixture-refresh-{}", exchange.grant.generation),
                    });
                    if let Some(scopes) = exchange.grant.scope {
                        body["scope"] = json!(scopes);
                    }
                    json_reply(body)
                }
            }));
        let server = tokio::spawn(async move {
            axum::serve(listener, routes).await.unwrap();
        });
        Self {
            token_url: format!("{base}/token"),
            jwks_url: format!("{base}/jwks"),
            http: Client::builder().no_proxy().build().unwrap(),
            pending,
            exchanges,
            server,
        }
    }

    fn service<'a>(&self, data_dir: &Path, store: &'a dyn CredentialStore) -> ChatGptSignIn<'a> {
        ChatGptSignIn {
            data_dir: data_dir.into(),
            store,
            oauth: ChatGptOAuth {
                http: self.http.clone(),
                token_url: self.token_url.clone(),
                jwks_url: self.jwks_url.clone(),
            },
        }
    }

    async fn authorize(
        &self,
        service: &ChatGptSignIn<'_>,
        request: SignInRequest<'_>,
        reply: Reply,
    ) -> Result<SignedInAccount, SignInError> {
        let (client_id, prompt) = match request {
            SignInRequest::NewAccount => (DYNAMIC_CLIENT, None),
            SignInRequest::Existing(key) => (key.client_id.as_str(), None),
            SignInRequest::EnablePlanUsage(key) => (key.client_id.as_str(), Some("consent")),
        };
        service
            .sign_in_with_browser(request, |url| {
                assert_eq!(url.origin().ascii_serialization(), ISSUER);
                assert_eq!(url.path(), Url::parse(AUTHORIZE).unwrap().path());
                let params: HashMap<_, _> = url.query_pairs().collect();
                assert_eq!(params["client_id"], client_id);
                assert_eq!(params.get("prompt").map(|value| value.as_ref()), prompt);
                assert_eq!(params["scope"], SCOPES);
                assert_eq!(params["resource"], RESOURCE);
                assert_eq!(params["code_challenge_method"], "S256");
                assert_eq!(
                    params.get("agent_name_hint").map(|name| name.as_ref()),
                    (client_id == DYNAMIC_CLIENT).then_some("Morgan")
                );
                let saved_host = fs::read_to_string(service.data_dir.join(HOST_ID_FILE)).unwrap();
                assert_eq!(params["ext_agent_host_id"], saved_host.trim());

                let mut callback = Url::parse(&params["redirect_uri"]).unwrap();
                assert_eq!(callback.host_str(), Some("127.0.0.1"));
                callback
                    .query_pairs_mut()
                    .append_pair("state", &params["state"]);
                match reply {
                    Reply::New(grant) | Reply::Returning(grant) => {
                        *self.pending.lock().unwrap() = Some(Exchange {
                            nonce: params["nonce"].to_string(),
                            redirect: params["redirect_uri"].to_string(),
                            challenge: params["code_challenge"].to_string(),
                            grant,
                        });
                        callback
                            .query_pairs_mut()
                            .append_pair("code", "mock-authorization-code");
                        if matches!(reply, Reply::New(_)) {
                            callback
                                .query_pairs_mut()
                                .append_pair("client_id", CLIENT_ID);
                        }
                    }
                    Reply::Declined => {
                        callback
                            .query_pairs_mut()
                            .append_pair("error", "access_denied");
                    }
                    Reply::DifferentClient => {
                        callback.query_pairs_mut().extend_pairs([
                            ("code", "mock-authorization-code"),
                            ("client_id", "oaiapp_unexpected"),
                        ]);
                    }
                }
                let http = self.http.clone();
                tokio::spawn(async move {
                    http.get(callback)
                        .send()
                        .await
                        .unwrap()
                        .error_for_status()
                        .unwrap();
                });
                Ok(())
            })
            .await
    }
}

impl Drop for MockAuthorization {
    fn drop(&mut self) {
        self.server.abort();
    }
}

fn json_reply(value: Value) -> ([(header::HeaderName, &'static str); 1], String) {
    (
        [(header::CONTENT_TYPE, "application/json")],
        value.to_string(),
    )
}

fn signed_id_token(key: &KeyPair, exchange: &Exchange) -> String {
    let header = json!({"alg":"RS256","kid":"mock-key"});
    let claims = json!({
        "iss": ISSUER, "aud": CLIENT_ID, "sub":exchange.grant.subject,
        "nonce":exchange.nonce, "email":EMAIL, "exp":4102444800_u64
    });
    let message = format!(
        "{}.{}",
        URL_SAFE_NO_PAD.encode(header.to_string()),
        URL_SAFE_NO_PAD.encode(claims.to_string())
    );
    let mut signature = vec![0; key.public_key().modulus_len()];
    key.sign(
        &RSA_PKCS1_SHA256,
        &SystemRandom::new(),
        message.as_bytes(),
        &mut signature,
    )
    .unwrap();
    format!("{message}.{}", URL_SAFE_NO_PAD.encode(signature))
}

fn grant(scope: Option<&'static str>, generation: u8) -> Grant {
    Grant {
        subject: SUBJECT,
        scope,
        generation,
    }
}

#[tokio::test]
async fn identity_only_sign_in_is_saved_and_explicit_reconsent_reuses_the_registration() {
    let server = MockAuthorization::start().await;
    let data = tempfile::tempdir().unwrap();
    let store = FileCredentialStore::new(data.path());
    let service = server.service(data.path(), &store);
    let account = server
        .authorize(
            &service,
            SignInRequest::NewAccount,
            Reply::New(grant(Some(IDENTITY_SCOPES), 1)),
        )
        .await
        .unwrap();
    assert_eq!(account.key.client_id, CLIENT_ID);
    assert_eq!(account.key.subject, SUBJECT);
    assert_eq!(account.email.as_deref(), Some(EMAIL));
    assert_eq!(account.plan_usage, PlanUsage::Disabled);
    let view = serde_json::to_value(&account).unwrap().to_string();
    assert!(!view.contains("token") && !view.contains("host_id"));
    let first = store.get(&account.key).unwrap().unwrap();
    assert!(!first.id_token.is_empty());
    assert_eq!(first.access_token, "fixture-access-1");
    assert_eq!(first.expires_at - first.saved_at, 3600);

    let reopened_store = FileCredentialStore::new(data.path());
    let reopened = server.service(data.path(), &reopened_store);
    let enabled = server
        .authorize(
            &reopened,
            SignInRequest::EnablePlanUsage(&account.key),
            Reply::Returning(grant(Some(SCOPES), 2)),
        )
        .await
        .unwrap();
    assert_eq!(enabled.plan_usage, PlanUsage::Enabled);
    assert!(enabled.key == account.key);
    let renewed = reopened_store.get(&enabled.key).unwrap().unwrap();
    assert_eq!(first.host_id, renewed.host_id);
    assert_eq!(renewed.access_token, "fixture-access-2");
    assert_eq!(renewed.refresh_token.as_deref(), Some("fixture-refresh-2"));
    assert_eq!(server.exchanges.load(Ordering::SeqCst), 2);
}

#[tokio::test]
async fn declined_mismatched_and_unverified_sign_ins_preserve_the_active_credentials() {
    let server = MockAuthorization::start().await;
    let data = tempfile::tempdir().unwrap();
    let store = FileCredentialStore::new(data.path());
    let service = server.service(data.path(), &store);
    let account = server
        .authorize(
            &service,
            SignInRequest::NewAccount,
            Reply::New(grant(Some(SCOPES), 1)),
        )
        .await
        .unwrap();
    let declined = server
        .authorize(
            &service,
            SignInRequest::EnablePlanUsage(&account.key),
            Reply::Declined,
        )
        .await;
    assert!(matches!(
        declined,
        Err(SignInError::OAuth(Error::AuthorizationDenied))
    ));
    let mismatched_client = server
        .authorize(
            &service,
            SignInRequest::Existing(&account.key),
            Reply::DifferentClient,
        )
        .await;
    assert!(matches!(
        mismatched_client,
        Err(SignInError::OAuth(Error::Protocol(
            "OAuth callback returned a different client ID"
        )))
    ));
    assert_eq!(server.exchanges.load(Ordering::SeqCst), 1);

    let different = Grant {
        subject: "different-account",
        ..grant(Some(SCOPES), 2)
    };
    let mismatch = server
        .authorize(
            &service,
            SignInRequest::Existing(&account.key),
            Reply::Returning(different),
        )
        .await;
    assert!(matches!(
        mismatch,
        Err(SignInError::OAuth(Error::Protocol(
            "Signed-in account differs from the selected account"
        )))
    ));
    assert_eq!(server.exchanges.load(Ordering::SeqCst), 2);
    assert_eq!(
        store.get(&account.key).unwrap().unwrap().access_token,
        "fixture-access-1"
    );
    let other = CredentialKey {
        subject: "different-account".into(),
        ..account.key
    };
    assert!(store.get(&other).unwrap().is_none());
}

#[tokio::test]
async fn a_missing_scope_response_does_not_grant_plan_usage() {
    let server = MockAuthorization::start().await;
    let data = tempfile::tempdir().unwrap();
    let store = FileCredentialStore::new(data.path());
    let service = server.service(data.path(), &store);
    let account = server
        .authorize(
            &service,
            SignInRequest::NewAccount,
            Reply::New(grant(None, 1)),
        )
        .await
        .unwrap();
    assert_eq!(account.plan_usage, PlanUsage::Disabled);
    assert!(store.get(&account.key).unwrap().unwrap().scopes.is_empty());
}

#[test]
fn parallel_host_initialization_uses_one_id_and_invalid_ids_are_reported() {
    let data = tempfile::tempdir().unwrap();
    let path = data.path().join(HOST_ID_FILE);
    let saved = std::thread::scope(|threads| {
        let concurrent = threads.spawn(|| load_or_create_host_id(&path).unwrap());
        let id = load_or_create_host_id(&path).unwrap();
        assert_eq!(id, concurrent.join().unwrap());
        id
    });
    assert!(saved.starts_with("urn:uuid:"));
    fs::write(&path, "invalid").unwrap();
    assert!(matches!(
        load_or_create_host_id(&path),
        Err(SignInError::InvalidHostId)
    ));
}

#[tokio::test]
async fn verified_sign_in_reports_a_storage_failure_before_returning_an_account() {
    use std::os::unix::fs::PermissionsExt;

    let server = MockAuthorization::start().await;
    let data = tempfile::tempdir().unwrap();
    let directory = data.path().join("credentials");
    fs::create_dir(&directory).unwrap();
    fs::set_permissions(&directory, fs::Permissions::from_mode(0o755)).unwrap();

    let store = FileCredentialStore::new(data.path());
    let service = server.service(data.path(), &store);
    let result = server
        .authorize(
            &service,
            SignInRequest::NewAccount,
            Reply::New(grant(Some(SCOPES), 1)),
        )
        .await;
    assert!(matches!(
        result,
        Err(SignInError::Store(CredentialError::UnsafeStorage))
    ));
    assert_eq!(server.exchanges.load(Ordering::SeqCst), 1);
    assert_eq!(fs::read_dir(&directory).unwrap().count(), 0);
}
