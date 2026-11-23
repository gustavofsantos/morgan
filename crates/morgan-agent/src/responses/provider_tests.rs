use super::*;
use crate::{
    agent::{AgentEvent, Prompt, Settings, ToolExecutor, run_turn},
    credentials::{CredentialKey, CredentialRecord, CredentialStore, FileCredentialStore},
};
use axum::{
    Router,
    body::Bytes,
    http::{HeaderMap, StatusCode, header},
    routing::{get, post},
};
use reqwest::Client;
use std::time::{SystemTime, UNIX_EPOCH};
use tokio::net::TcpListener;

const INITIAL: &str = include_str!("../../tests/fixtures/siwc/with-reasoning-tool-call.sse");
const FINAL: &str = include_str!("../../tests/fixtures/siwc/with-reasoning-continuation.sse");

struct NumberTool(Vec<ToolDefinition>);

impl ToolExecutor for NumberTool {
    fn definitions(&self) -> &[ToolDefinition] {
        &self.0
    }

    fn execute<'a>(&'a mut self, call: &'a ToolCall) -> BoxFuture<'a, ToolOutcome> {
        Box::pin(async move { ToolOutcome::Success(json!({"reported": call.arguments["number"]})) })
    }
}

fn provider<'a>(store: &'a dyn CredentialStore, base_url: String) -> OpenAiResponses<'a> {
    let key = CredentialKey {
        issuer: "https://auth.openai.com".into(),
        client_id: "oaiapp_fixture".into(),
        subject: "fixture".into(),
    };
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_secs();
    store
        .put(&CredentialRecord {
            key: key.clone(),
            email: None,
            host_id: "urn:uuid:fixture".into(),
            id_token: "fixture-id".into(),
            access_token: "fixture-access".into(),
            refresh_token: None,
            scopes: vec!["chatgpt.tokens.use.direct".into()],
            expires_at: now + 3600,
            saved_at: now,
        })
        .unwrap();
    let mut provider = OpenAiResponses::new(ChatGptConnection::new(key, store).unwrap()).unwrap();
    provider.wire = Responses {
        http: Client::builder().no_proxy().build().unwrap(),
        base_url,
    };
    provider
}

#[tokio::test]
#[expect(
    clippy::too_many_lines,
    reason = "legacy: over the complexity limit; shrink it, never grow it"
)]
async fn real_spike_streams_drive_a_complete_stateless_tool_turn_over_mock_http() {
    let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    let base = format!("http://{}/v1", listener.local_addr().unwrap());
    let routes = Router::new()
        .route("/v1/models", get(|headers: HeaderMap| async move {
            assert_eq!(headers[header::AUTHORIZATION], "Bearer fixture-access");
            ([(header::CONTENT_TYPE, "application/json")], json!({"models":[
                {"slug":"b", "display_name":"Model B","visibility":"list","context_window":128000,
                 "supported_reasoning_levels":[{"effort":"high"}],"input_modalities":["text","image"],"supports_function_calling":true},
                {"slug":"hidden","display_name":"Hidden","visibility":"hidden"},
                {"slug":"a","display_name":"Model A","visibility":"list"},
            ]}).to_string())
        }))
        .route("/v1/responses", post(|headers: HeaderMap, body: Bytes| async move {
            assert_eq!(headers[header::AUTHORIZATION], "Bearer fixture-access");
            let body: Value = serde_json::from_slice(&body).unwrap();
            assert_eq!(body["store"], false);
            assert_eq!(body["stream"], true);
            assert_eq!(body["instructions"], "Use Morgan tools.");
            assert_eq!(body["tools"][0]["type"], "namespace");
            assert_eq!(body["tools"][0]["name"], "probe");
            assert_eq!(body["tools"][0]["tools"][0]["name"], "report_number");
            assert!(body.get("previous_response_id").is_none() && body.get("max_output_tokens").is_none());
            let input = body["input"].as_array().unwrap();
            assert_eq!(input[0]["content"][0]["text"], "Report two numbers.");
            let sse = if input.len() == 1 {
                INITIAL
            } else {
                assert_eq!(input.len(), 6);
                assert_eq!(input[1]["type"], "reasoning");
                assert_eq!(input[1]["encrypted_content"], "[redacted]");
                assert_eq!(input[2]["namespace"], "probe");
                assert_eq!(input[2]["call_id"], input[4]["call_id"]);
                assert_eq!(input[3]["call_id"], input[5]["call_id"]);
                assert_eq!(input[4]["type"], "function_call_output");
                FINAL
            };
            ([(header::CONTENT_TYPE, "text/event-stream")], sse)
        }));
    let server = tokio::spawn(async move {
        axum::serve(listener, routes).await.unwrap();
    });
    let temp = tempfile::tempdir().unwrap();
    let store = FileCredentialStore::new(temp.path());
    let mut provider = provider(&store, base);
    let models = provider.models().await.unwrap();
    assert_eq!(
        models
            .iter()
            .map(|model| model.id.as_str())
            .collect::<Vec<_>>(),
        ["b", "a"]
    );
    assert_eq!(models[0].capabilities.context_window, Some(128000));
    assert_eq!(models[0].capabilities.reasoning_efforts, ["high"]);
    assert!(models[0].capabilities.image_input && models[0].capabilities.tool_calling);
    let mut tools = NumberTool(vec![ToolDefinition {
        name: "probe.report_number".into(),
        description: "Report a number".into(),
        input_schema: json!({"type":"object"}),
    }]);
    let settings = Settings {
        model: "b".into(),
        instructions: Some("Use Morgan tools.".into()),
        reasoning_effort: Some("high".into()),
        budget: Default::default(),
    };
    let mut items = Vec::new();
    let mut events = Vec::new();
    run_turn(
        &mut provider,
        &mut tools,
        &settings,
        &mut items,
        Prompt {
            text: "Report two numbers.".into(),
            attachments: vec![],
        },
        |event| events.push(event),
    )
    .await
    .unwrap();
    assert!(
        events
            .iter()
            .any(|event| matches!(event, AgentEvent::TextDelta { .. }))
    );
    assert!(
        events
            .iter()
            .any(|event| matches!(event, AgentEvent::Usage(_)))
    );
    assert!(matches!(
        items.last(),
        Some(Item::Assistant(AssistantItem::Text { .. }))
    ));
    server.abort();
}

#[tokio::test]
async fn http_errors_keep_details_and_only_usage_errors_include_a_usage_link() {
    let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    let base = format!("http://{}/v1", listener.local_addr().unwrap());
    let routes = Router::new().route("/v1/models", get(|| async {
        (StatusCode::BAD_REQUEST, [("x-request-id", "req_fixture"), ("content-type", "application/json")],
         r#"{"error":{"code":"subscription_sharing_unsupported_capability","param":"tools"}}"#)
    }));
    let server = tokio::spawn(async move {
        axum::serve(listener, routes).await.unwrap();
    });
    let temp = tempfile::tempdir().unwrap();
    let store = FileCredentialStore::new(temp.path());
    let Err(error) = provider(&store, base).models().await else {
        panic!("expected provider failure");
    };
    assert_eq!(error.kind, Kind::UnsupportedCapability);
    assert!(error.message.contains("tools"));
    assert!(error.usage_url.is_none());
    let failure = error.failure.unwrap();
    assert_eq!(failure.status, Some(400));
    assert_eq!(failure.request_id.as_deref(), Some("req_fixture"));
    assert_eq!(failure.param.as_deref(), Some("tools"));
    server.abort();
}

#[tokio::test]
async fn sse_distinguishes_failed_incomplete_interrupted_and_usage_limits() {
    for (payload, kind) in [
        (
            r#"{"type":"response.failed","response":{"error":{"code":"subscription_sharing_usage_limit_exceeded"}}}"#,
            Kind::UsageLimit,
        ),
        (
            r#"{"type":"error","code":"subscription_sharing_usage_unavailable"}"#,
            Kind::Retryable,
        ),
        (r#"{"type":"response.failed"}"#, Kind::StreamFailed),
        (r#"{"type":"response.incomplete"}"#, Kind::StreamIncomplete),
        (r#"{"type":"response.created"}"#, Kind::StreamInterrupted),
    ] {
        let bytes = format!("data: {payload}\n\n").into_bytes();
        let response = ResponseStream::from_bytes(stream::iter([Ok::<_, ()>(bytes)]));
        let error = normalize(response, "fixture".into())
            .next()
            .await
            .unwrap()
            .err()
            .unwrap();
        assert_eq!(error.kind, kind);
        assert_eq!(
            error.usage_url.as_deref(),
            (kind == Kind::UsageLimit).then_some(CHATGPT_USAGE_URL)
        );
    }
}
