use super::*;
use crate::credentials::FileCredentialStore;
use axum::{
    Router,
    body::Bytes,
    http::header,
    routing::{get, post},
};
use reqwest::Client;
use serde_json::json;
use std::{
    collections::HashMap,
    sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    },
};
use tokio::{net::TcpListener, task::JoinHandle};

struct Mock {
    base: String,
    refreshes: Arc<AtomicUsize>,
    revocations: Arc<AtomicUsize>,
    server: JoinHandle<()>,
}

#[derive(Clone, Copy)]
enum RefreshReply {
    Success,
    Reused,
    Unavailable,
}

impl Mock {
    async fn start(reply: RefreshReply, revoke_status: StatusCode) -> Self {
        let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let metadata = json!({"issuer":ISSUER, "revocation_endpoint":format!("{base}/revoke")});
        let refreshes = Arc::new(AtomicUsize::new(0));
        let revocations = Arc::new(AtomicUsize::new(0));
        let count_refresh = Arc::clone(&refreshes);
        let count_revoke = Arc::clone(&revocations);
        let routes = Router::new()
            .route("/discovery", get(move || async move { json_reply(StatusCode::OK, metadata) }))
            .route("/token", post(move |body: Bytes| {
                let count = Arc::clone(&count_refresh);
                async move {
                    count.fetch_add(1, Ordering::SeqCst);
                    let body = parse_form(&body);
                    assert_eq!(body["grant_type"], "refresh_token");
                    assert_eq!(body["client_id"], "oaiapp_fixture");
                    assert_eq!(body["refresh_token"], "fixture-old-refresh");
                    assert!(!body.contains_key("scope"));
                    match reply {
                        RefreshReply::Success => json_reply(StatusCode::OK, json!({
                            "token_type":"Bearer", "expires_in":3600, "access_token":"fixture-new",
                            "refresh_token":"fixture-new-refresh", "scope":format!("openid {PLAN_SCOPE}")
                        })),
                        RefreshReply::Reused => json_reply(StatusCode::BAD_REQUEST, json!({"error":"refresh_token_reused"})),
                        RefreshReply::Unavailable => json_reply(StatusCode::SERVICE_UNAVAILABLE, json!({})),
                    }
                }
            }))
            .route("/revoke", post(move |body: Bytes| {
                let count = Arc::clone(&count_revoke);
                async move {
                    count.fetch_add(1, Ordering::SeqCst);
                    let body = parse_form(&body);
                    assert_eq!(body["token"], "fixture-old-refresh");
                    assert_eq!(body["token_type_hint"], "refresh_token");
                    assert_eq!(body["client_id"], "oaiapp_fixture");
                    revoke_status
                }
            }));
        let server = tokio::spawn(async move {
            axum::serve(listener, routes).await.unwrap();
        });
        Self {
            base,
            refreshes,
            revocations,
            server,
        }
    }

    fn connection<'a>(
        &self,
        key: CredentialKey,
        store: &'a dyn CredentialStore,
    ) -> ChatGptConnection<'a> {
        ChatGptConnection {
            key,
            store,
            oauth: ChatGptOAuth {
                http: Client::builder().no_proxy().build().unwrap(),
                token_url: format!("{}/token", self.base),
                jwks_url: String::new(),
            },
            discovery: Url::parse(&format!("{}/discovery", self.base)).unwrap(),
        }
    }
}

impl Drop for Mock {
    fn drop(&mut self) {
        self.server.abort();
    }
}

fn parse_form(body: &[u8]) -> HashMap<String, String> {
    Url::parse(&format!(
        "http://localhost/?{}",
        std::str::from_utf8(body).unwrap()
    ))
    .unwrap()
    .query_pairs()
    .into_owned()
    .collect()
}

fn json_reply(
    status: StatusCode,
    value: serde_json::Value,
) -> (StatusCode, [(header::HeaderName, &'static str); 1], String) {
    (
        status,
        [(header::CONTENT_TYPE, "application/json")],
        value.to_string(),
    )
}

fn saved(store: &dyn CredentialStore, near_expiry: bool) -> CredentialKey {
    let key = CredentialKey {
        issuer: ISSUER.into(),
        client_id: "oaiapp_fixture".into(),
        subject: "test-subject".into(),
    };
    let now = timestamp().unwrap();
    store
        .put(&CredentialRecord {
            key: key.clone(),
            email: None,
            host_id: "urn:uuid:fixture".into(),
            id_token: "fixture-id".into(),
            access_token: "fixture-old".into(),
            refresh_token: Some("fixture-old-refresh".into()),
            scopes: vec![PLAN_SCOPE.into()],
            expires_at: now + if near_expiry { 10 } else { 3600 },
            saved_at: now,
        })
        .unwrap();
    key
}

fn unauthorized() -> Error {
    Error::Http {
        status: StatusCode::UNAUTHORIZED,
        code: None,
        param: None,
        request_id: None,
    }
}

#[tokio::test]
async fn concurrent_requests_use_one_refresh_and_persist_the_complete_rotated_set() {
    let temp = tempfile::tempdir().unwrap();
    let store = FileCredentialStore::new(temp.path());
    let other_store = FileCredentialStore::new(temp.path());
    let key = saved(&store, true);
    let server = Mock::start(RefreshReply::Success, StatusCode::OK).await;
    let left = server.connection(key.clone(), &store);
    let right = server.connection(key.clone(), &other_store);
    let (first, second) = tokio::join!(
        left.request(|token| Box::pin(async { Ok(token) })),
        right.request(|token| Box::pin(async { Ok(token) })),
    );
    assert_eq!(first.unwrap(), "fixture-new");
    assert_eq!(second.unwrap(), "fixture-new");
    assert_eq!(server.refreshes.load(Ordering::SeqCst), 1);
    let saved = store.get(&key).unwrap().unwrap();
    assert_eq!(saved.refresh_token.as_deref(), Some("fixture-new-refresh"));
    assert_eq!(saved.expires_at - saved.saved_at, 3600);
    assert_eq!(saved.scopes, ["openid", PLAN_SCOPE]);
}

#[tokio::test]
async fn an_http_401_refreshes_and_retries_the_request_only_once() {
    let temp = tempfile::tempdir().unwrap();
    let store = FileCredentialStore::new(temp.path());
    let server = Mock::start(RefreshReply::Success, StatusCode::OK).await;
    let connection = server.connection(saved(&store, false), &store);
    let mut attempts = Vec::new();
    let result = connection
        .request(|token| {
            attempts.push(token);
            Box::pin(async { Err::<(), _>(unauthorized()) })
        })
        .await;
    assert!(matches!(
        result,
        Err(ConnectionError::Request(Error::Http {
            status: StatusCode::UNAUTHORIZED,
            ..
        }))
    ));
    assert_eq!(attempts, ["fixture-old", "fixture-new"]);
    assert_eq!(server.refreshes.load(Ordering::SeqCst), 1);
}

#[tokio::test]
async fn terminal_refresh_clears_tokens_and_a_transient_failure_keeps_them() {
    for reply in [RefreshReply::Reused, RefreshReply::Unavailable] {
        let temp = tempfile::tempdir().unwrap();
        let store = FileCredentialStore::new(temp.path());
        let key = saved(&store, true);
        let server = Mock::start(reply, StatusCode::OK).await;
        let connection = server.connection(key.clone(), &store);
        let result = connection
            .request(|_| Box::pin(async { panic!("request must wait for refresh") }))
            .await;
        let record = store.get(&key).unwrap().unwrap();
        assert!(record.key == key);
        assert_eq!(record.host_id, "urn:uuid:fixture");
        match reply {
            RefreshReply::Reused => {
                assert!(matches!(result, Err::<(), _>(ConnectionError::SignedOut)));
                assert!(
                    record.id_token.is_empty()
                        && record.access_token.is_empty()
                        && record.refresh_token.is_none()
                );
                assert_eq!(
                    connection.account().unwrap().unwrap().status,
                    ConnectionStatus::SignedOut
                );
                assert_eq!(server.refreshes.load(Ordering::SeqCst), 1);
            }
            RefreshReply::Unavailable => {
                assert!(matches!(
                    result,
                    Err(ConnectionError::Refresh(Error::Http {
                        status: StatusCode::SERVICE_UNAVAILABLE,
                        ..
                    }))
                ));
                assert_eq!(record.refresh_token.as_deref(), Some("fixture-old-refresh"));
                assert_eq!(server.refreshes.load(Ordering::SeqCst), 3);
            }
            RefreshReply::Success => unreachable!(),
        }
    }
}

#[tokio::test]
async fn sign_out_discovers_the_revocation_endpoint_and_preserves_registration() {
    for (status, expected, attempts) in [
        (StatusCode::OK, Revocation::Confirmed, 1),
        (StatusCode::SERVICE_UNAVAILABLE, Revocation::Unconfirmed, 3),
    ] {
        let temp = tempfile::tempdir().unwrap();
        let store = FileCredentialStore::new(temp.path());
        let key = saved(&store, false);
        let server = Mock::start(RefreshReply::Success, status).await;
        let connection = server.connection(key.clone(), &store);
        assert_eq!(connection.sign_out().await.unwrap(), expected);
        assert_eq!(server.revocations.load(Ordering::SeqCst), attempts);
        let record = store.get(&key).unwrap().unwrap();
        assert!(record.key == key);
        assert_eq!(record.host_id, "urn:uuid:fixture");
        assert!(
            record.id_token.is_empty()
                && record.access_token.is_empty()
                && record.refresh_token.is_none()
        );
    }
}
