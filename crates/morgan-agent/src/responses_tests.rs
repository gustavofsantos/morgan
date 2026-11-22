use super::*;
use axum::{
    Router,
    body::Bytes,
    http::{HeaderMap, StatusCode, header},
    routing::{get, post},
};
use serde_json::json;
use tokio::net::TcpListener;

#[tokio::test]
#[expect(
    clippy::too_many_lines,
    reason = "legacy: over the complexity limit; shrink it, never grow it"
)]
async fn requests_use_the_selected_credential_and_send_complete_stateless_history() {
    let upstream = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    let base_url = format!("http://{}/v1", upstream.local_addr().unwrap());
    let routes = Router::new()
        .route("/v1/models", get(|headers: HeaderMap| async move {
            assert_eq!(headers[header::AUTHORIZATION], "Bearer fixture-access");
            ([(header::CONTENT_TYPE, "application/json")],
             r#"{"models":[{"slug":"fixture-model","display_name":"Fixture Model","visibility":"list","reasoning":true}]}"#)
        }))
        .route("/v1/responses", post(|headers: HeaderMap, body: Bytes| async move {
            assert_eq!(headers[header::AUTHORIZATION], "Bearer fixture-access");
            let payload: Value = serde_json::from_slice(&body).unwrap();
            assert_eq!(payload["store"], false);
            assert_eq!(payload["stream"], true);
            assert!(payload.get("previous_response_id").is_none());
            assert_eq!(payload["input"][0], json!({"role":"user","content":"Report 7."}));
            let reply = if payload["input"].as_array().unwrap().len() == 1 {
                assert_eq!(payload["tool_choice"], "required");
                include_str!("../tests/fixtures/round_trip.sse")
            } else {
                assert_eq!(payload["input"][1]["type"], "function_call");
                assert_eq!(payload["input"][2]["type"], "function_call_output");
                assert_eq!(payload["input"][1]["call_id"], payload["input"][2]["call_id"]);
                assert_eq!(payload["input"][2]["output"], "{\"reported\":7}");
                "data: {\"type\":\"response.completed\",\"response\":{\"output\":[{\"type\":\"message\",\"role\":\"assistant\",\"content\":[{\"type\":\"output_text\",\"text\":\"7\"}]}]}}\n\n"
            };
            ([(header::CONTENT_TYPE, "text/event-stream")], reply)
        }));
    let server = tokio::spawn(async {
        axum::serve(upstream, routes).await.unwrap();
    });
    let client = Responses {
        http: Client::builder().no_proxy().build().unwrap(),
        base_url,
    };
    let models = client.list_models("fixture-access").await.unwrap();
    assert_eq!(models[0].capabilities["reasoning"], true);
    let mut history = vec![json!({"role":"user","content":"Report 7."})];
    let request = Request {
        model: &models[0].slug,
        instructions: None,
        input: &[],
        tools: &[],
        tool_choice: None,
        reasoning: None,
        include: &[],
    };

    let mut events = client
        .stream(
            "fixture-access",
            Request {
                input: &history,
                tool_choice: Some("required"),
                ..request
            },
        )
        .await
        .unwrap();
    while let Some(event) = events.next_event().await.unwrap() {
        if event.terminal() == Some(Terminal::Completed) {
            history.push(event.fields["response"]["output"][0].clone());
        }
    }
    history.push(
        json!({"type":"function_call_output","call_id":"call_fixture","output":"{\"reported\":7}"}),
    );
    let mut events = client
        .stream(
            "fixture-access",
            Request {
                input: &history,
                tool_choice: Some("none"),
                ..request
            },
        )
        .await
        .unwrap();
    let completed = events.next_event().await.unwrap().unwrap();
    assert_eq!(completed.terminal(), Some(Terminal::Completed));
    assert_eq!(
        completed.fields["response"]["output"][0]["content"][0]["text"],
        "7"
    );
    server.abort();
}

#[tokio::test]
async fn quota_rejection_keeps_its_http_status_code_and_request_id() {
    let upstream = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    let base_url = format!("http://{}/v1", upstream.local_addr().unwrap());
    let routes = Router::new().route(
        "/v1/responses",
        post(|| async {
            (
                StatusCode::TOO_MANY_REQUESTS,
                [("x-request-id", "req_fixture")],
                r#"{"error":{"code":"subscription_sharing_usage_limit_exceeded"}}"#,
            )
        }),
    );
    let server = tokio::spawn(async {
        axum::serve(upstream, routes).await.unwrap();
    });
    let client = Responses {
        http: Client::builder().no_proxy().build().unwrap(),
        base_url,
    };
    let result = client
        .stream(
            "fixture-access",
            Request {
                model: "fixture-model",
                instructions: None,
                input: &[],
                tools: &[],
                tool_choice: None,
                reasoning: None,
                include: &[],
            },
        )
        .await;
    assert!(
        matches!(result, Err(Error::Http { status, code: Some(code), request_id: Some(id), .. })
        if status == StatusCode::TOO_MANY_REQUESTS && code == "subscription_sharing_usage_limit_exceeded" && id == "req_fixture")
    );
    server.abort();
}
