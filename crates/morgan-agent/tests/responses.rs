use futures_util::stream;
use morgan_agent::{
    Error,
    responses::{ResponseStream, Terminal},
};

#[tokio::test]
async fn streamed_tool_call_retains_completed_history_and_usage() {
    let fixture = include_bytes!("fixtures/round_trip.sse");
    let mut stream = ResponseStream::from_bytes(stream::iter(fixture.chunks(7).map(Ok::<_, ()>)));

    assert_eq!(
        stream.next_event().await.unwrap().unwrap().kind,
        "response.created"
    );
    let delta = stream.next_event().await.unwrap().unwrap();
    assert_eq!(delta.fields["delta"], "{\"number\":7}");
    let item = stream.next_event().await.unwrap().unwrap();
    assert_eq!(item.fields["item"]["call_id"], "call_fixture");
    let completed = stream.next_event().await.unwrap().unwrap();
    assert_eq!(completed.terminal(), Some(Terminal::Completed));
    assert_eq!(
        completed.fields["response"]["output"][0]["call_id"],
        "call_fixture"
    );
    assert_eq!(completed.fields["response"]["usage"]["total_tokens"], 30);
    assert!(stream.next_event().await.unwrap().is_none());
}

#[tokio::test]
async fn stream_preserves_terminal_failures_and_rejects_a_missing_terminal_event() {
    let cases = [
        (
            "data: {\"type\":\"response.failed\"}\r\n\r\n",
            Terminal::Failed,
        ),
        (
            "data: {\"type\":\"response.incomplete\"}\n\n",
            Terminal::Incomplete,
        ),
        (
            "data: {\"type\":\"error\",\ndata: \"code\":\"subscription_sharing_usage_limit_exceeded\"}\n\n",
            Terminal::Error,
        ),
    ];
    for (wire, terminal) in cases {
        let mut stream = ResponseStream::from_bytes(stream::iter([Ok::<_, ()>(wire.as_bytes())]));
        assert_eq!(
            stream.next_event().await.unwrap().unwrap().terminal(),
            Some(terminal)
        );
        assert!(stream.next_event().await.unwrap().is_none());
    }
    let mut stream = ResponseStream::from_bytes(stream::iter([Ok::<_, ()>(
        b"data: {\"type\":\"response.created\"}\n\n",
    )]));
    assert!(stream.next_event().await.unwrap().is_some());
    assert!(matches!(
        stream.next_event().await,
        Err(Error::Protocol(
            "Responses SSE ended before a terminal event"
        ))
    ));
}

#[tokio::test]
async fn captured_chatgpt_streams_replay_through_completion() {
    let captures: &[(&[u8], usize)] = &[
        (include_bytes!("fixtures/siwc/tool-call.sse"), 1),
        (include_bytes!("fixtures/siwc/continuation.sse"), 0),
        (
            include_bytes!("fixtures/siwc/with-reasoning-tool-call.sse"),
            2,
        ),
        (
            include_bytes!("fixtures/siwc/with-reasoning-continuation.sse"),
            0,
        ),
        (
            include_bytes!("fixtures/siwc/without-reasoning-tool-call.sse"),
            2,
        ),
        (
            include_bytes!("fixtures/siwc/without-reasoning-continuation.sse"),
            0,
        ),
    ];
    for (capture, expected_calls) in captures {
        let mut stream =
            ResponseStream::from_bytes(stream::iter(capture.chunks(103).map(Ok::<_, ()>)));
        let completed = loop {
            let event = stream.next_event().await.unwrap().unwrap();
            if event.terminal() == Some(Terminal::Completed) {
                break event;
            }
        };
        let response = &completed.fields["response"];
        assert_eq!(response["store"], false);
        let calls = response["output"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|item| item["type"] == "function_call")
            .count();
        assert_eq!(calls, *expected_calls);
        assert!(response["usage"]["input_tokens_details"]["cached_tokens"].is_number());
        assert!(stream.next_event().await.unwrap().is_none());
    }
}
