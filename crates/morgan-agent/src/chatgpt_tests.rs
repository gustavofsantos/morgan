use super::*;

#[tokio::test]
async fn registration_binds_a_loopback_callback_and_uses_fresh_pkce_and_nonce() {
    let oauth = ChatGptOAuth::new().unwrap();
    let sign_in = oauth.begin("urn:uuid:test-host", None).await.unwrap();
    let params: std::collections::HashMap<_, _> = sign_in.url.query_pairs().collect();
    assert_eq!(params["client_id"], DYNAMIC_CLIENT);
    assert_eq!(params["agent_name_hint"], "Morgan");
    assert_eq!(params["scope"], SCOPES);
    assert_eq!(params["nonce"], sign_in.nonce);
    assert_eq!(params["code_challenge_method"], "S256");
    assert_eq!(
        params["code_challenge"],
        URL_SAFE_NO_PAD.encode(digest(&SHA256, sign_in.verifier.as_bytes()).as_ref())
    );
    assert_eq!(
        params["redirect_uri"],
        format!(
            "http://{}{}",
            sign_in.listener.local_addr().unwrap(),
            CALLBACK_PATH
        )
    );
    let other = oauth.begin("urn:uuid:test-host", None).await.unwrap();
    assert_ne!(sign_in.state, other.state);
    assert_ne!(sign_in.nonce, other.nonce);
    assert_ne!(sign_in.verifier, other.verifier);
}

#[tokio::test]
async fn only_the_callback_for_the_pending_state_can_supply_an_exchange_code() {
    let oauth = ChatGptOAuth::new().unwrap();
    let sign_in = oauth.begin("urn:uuid:test-host", None).await.unwrap();
    let send_callbacks = async {
        let http = Client::builder().no_proxy().build().unwrap();
        for (state, status) in [
            ("wrong", StatusCode::BAD_REQUEST),
            (&sign_in.state, StatusCode::OK),
        ] {
            let response = http
                .get(&sign_in.redirect_uri)
                .query(&[
                    ("state", state),
                    ("code", "sample-code"),
                    ("client_id", "fixture-client"),
                ])
                .send()
                .await
                .unwrap();
            assert_eq!(response.status(), status);
            assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
        }
    };
    let (callback, ()) = tokio::join!(
        receive_callback(sign_in.listener, sign_in.state.clone()),
        send_callbacks,
    );
    assert_eq!(
        exchange_parameters(callback.unwrap(), &None).unwrap(),
        ("fixture-client".to_owned(), "sample-code".to_owned())
    );
}

#[test]
fn oauth_rejects_declined_consent_and_a_different_returning_client() {
    let saved = Some(Registration {
        client_id: "saved-client".into(),
        subject: "test-user".into(),
    });
    let returning = |client_id: Option<&str>, error: Option<&str>| Callback {
        state: "state".into(),
        code: Some("sample-code".into()),
        client_id: client_id.map(str::to_owned),
        error: error.map(str::to_owned),
    };
    assert!(exchange_parameters(returning(None, Some("access_denied")), &saved).is_err());
    assert!(exchange_parameters(returning(Some("other-client"), None), &saved).is_err());
    assert!(exchange_parameters(returning(Some(DYNAMIC_CLIENT), None), &None).is_err());
    assert_eq!(
        exchange_parameters(returning(None, None), &saved)
            .unwrap()
            .0,
        "saved-client"
    );
}

#[test]
fn openid_signature_issuer_audience_expiration_and_nonce_are_required() {
    let keys: JwkSet =
        serde_json::from_str(include_str!("../tests/fixtures/oidc_jwks.json")).unwrap();
    let token = include_str!("../tests/fixtures/oidc_id_token.jwt").trim();
    assert_eq!(
        verify_identity(token, &keys, "fixture-client", "test-nonce")
            .unwrap()
            .sub,
        "test-user"
    );
    assert!(verify_identity(token, &keys, "different-client", "test-nonce").is_err());
    assert!(verify_identity(token, &keys, "fixture-client", "different-nonce").is_err());
    let (head, _) = token.split_once('.').unwrap();
    assert!(
        verify_identity(
            &format!("{head}.e30.invalid"),
            &keys,
            "fixture-client",
            "test-nonce"
        )
        .is_err()
    );
    for (audience, fixture) in [
        (
            "fixture-client",
            include_str!("../tests/fixtures/oidc_wrong_issuer.jwt"),
        ),
        (
            "fixture-client",
            include_str!("../tests/fixtures/oidc_expired.jwt"),
        ),
    ] {
        assert!(verify_identity(fixture.trim(), &keys, audience, "test-nonce").is_err());
    }
}

#[tokio::test]
#[expect(
    clippy::too_many_lines,
    reason = "legacy: over the complexity limit; shrink it, never grow it"
)]
async fn oauth_exchanges_the_issued_client_and_uses_the_latest_refresh_token() {
    use axum::{body::Bytes, routing::post};
    use serde_json::json;

    let token_endpoint = |body: Bytes| async move {
        let params: std::collections::HashMap<_, _> = Url::parse(&format!(
            "http://localhost/?{}",
            std::str::from_utf8(&body).unwrap()
        ))
        .unwrap()
        .query_pairs()
        .into_owned()
        .collect();
        assert_eq!(params["client_id"], "fixture-client");
        assert_eq!(params["resource"], RESOURCE);
        let tokens = match params["grant_type"].as_str() {
            "authorization_code" => {
                assert_eq!(params["code"], "sample-code");
                assert!(params["redirect_uri"].starts_with("http://127.0.0.1:"));
                assert_eq!(params["code_verifier"].len(), 43);
                json!({
                    "id_token": include_str!("../tests/fixtures/oidc_id_token.jwt").trim(),
                    "refresh_token": "first-fixture-refresh",
                    "access_token": "first-fixture-access",
                    "token_type": "Bearer", "expires_in": 3600, "scope": SCOPES
                })
            }
            "refresh_token" => {
                assert!(!params.contains_key("scope"));
                let refresh_token = match params["refresh_token"].as_str() {
                    "first-fixture-refresh" => "second-fixture-refresh",
                    "second-fixture-refresh" => "second-fixture-refresh",
                    _ => panic!("unexpected refresh token"),
                };
                json!({
                    "refresh_token": refresh_token, "access_token": "renewed-fixture-access",
                    "token_type": "Bearer", "expires_in": 3600
                })
            }
            _ => panic!("unexpected OAuth grant"),
        };
        (
            [(header::CONTENT_TYPE, "application/json")],
            tokens.to_string(),
        )
    };

    let mock_server = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    let base = format!("http://{}", mock_server.local_addr().unwrap());
    let routes = Router::new().route("/token", post(token_endpoint)).route(
        "/jwks",
        get(|| async {
            (
                [(header::CONTENT_TYPE, "application/json")],
                include_str!("../tests/fixtures/oidc_jwks.json"),
            )
        }),
    );
    let mock = tokio::spawn(async {
        axum::serve(mock_server, routes).await.unwrap();
    });
    let oauth = ChatGptOAuth {
        http: Client::builder().no_proxy().build().unwrap(),
        token_url: format!("{base}/token"),
        jwks_url: format!("{base}/jwks"),
    };
    let mut sign_in = oauth.begin("urn:uuid:test-host", None).await.unwrap();
    sign_in.nonce = "test-nonce".into();
    let uri = sign_in.redirect_uri.clone();
    let state = sign_in.state.clone();
    let authorize = async {
        let response = oauth
            .http
            .get(uri)
            .query(&[
                ("state", state.as_str()),
                ("client_id", "fixture-client"),
                ("code", "sample-code"),
            ])
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::OK);
    };
    let (session, ()) = tokio::join!(oauth.finish(sign_in), authorize);
    let mut session = session.unwrap();
    assert_eq!(session.registration().subject, "test-user");
    assert_eq!(session.access_token().unwrap(), "first-fixture-access");
    assert!(oauth.refresh(&mut session).await.unwrap());
    assert_eq!(session.access_token().unwrap(), "renewed-fixture-access");
    assert!(!oauth.refresh(&mut session).await.unwrap());
    assert!(session.expires_at().unwrap() > SystemTime::now());
    session.scopes = "openid profile email".into();
    assert!(session.access_token().is_err());
    mock.abort();
}
