//! What a run reports to dev telemetry: timings and counts, never text.

use std::sync::{Arc, Mutex};

use morgan_agent::{
    agent::{Prompt, Settings, ToolDefinition, ToolOutcome},
    run::Run,
    scripted::{Reply, ScriptedProvider},
    tools::ToolSet,
};
use serde_json::json;
use tracing_subscriber::fmt::{MakeWriter, format::FmtSpan};

#[derive(Clone, Default)]
struct Capture(Arc<Mutex<Vec<u8>>>);

impl<'a> MakeWriter<'a> for Capture {
    type Writer = Capture;
    fn make_writer(&'a self) -> Self::Writer {
        self.clone()
    }
}

impl std::io::Write for Capture {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(buf);
        Ok(buf.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

#[tokio::test]
async fn spans_carry_first_delta_time_counts_and_outcomes_but_no_text() {
    let capture = Capture::default();
    let subscriber = tracing_subscriber::fmt()
        .with_ansi(false)
        .with_max_level(tracing::Level::TRACE)
        .with_span_events(FmtSpan::CLOSE)
        .with_writer(capture.clone())
        .finish();
    let _guard = tracing::subscriber::set_default(subscriber);

    let settings = Settings {
        model: "scripted".into(),
        instructions: Some("private instructions".into()),
        reasoning_effort: None,
        budget: Default::default(),
    };
    let mut provider = ScriptedProvider::new(
        "c",
        [
            Reply::new()
                .tool_call("a", "echo", json!({"secret": "private arguments"}))
                .tool_call("b", "private_made_up_tool", json!({}))
                .done(),
            Reply::new().text("m", "private answer", 3).done(),
        ],
    );
    let mut tools = ToolSet::new().with(
        ToolDefinition {
            name: "echo".into(),
            description: "echo".into(),
            input_schema: json!({"type": "object"}),
        },
        |arguments| Box::pin(async move { ToolOutcome::Success(arguments) }),
    );
    let mut history = Vec::new();
    Run::new(&mut provider, &mut tools, &settings)
        .turn(
            &mut history,
            Some(Prompt {
                text: "private note from Maya".into(),
                attachments: Vec::new(),
            }),
            |_| {},
        )
        .await
        .unwrap();

    let log = String::from_utf8(capture.0.lock().unwrap().clone()).unwrap();
    // Lines where the span `name` itself closes (the last span of the chain).
    let line = |name: &str| {
        log.lines()
            .filter(|line| {
                line.split(": morgan_agent::run: close")
                    .next()
                    .and_then(|chain| chain.rsplit("}:").next())
                    .is_some_and(|last| last.trim_start().contains(&format!("{name}{{")))
                    && line.contains(": close")
            })
            .collect::<Vec<_>>()
    };
    let requests = line("agent.request");
    assert_eq!(requests.len(), 2, "{log}");
    assert!(requests[0].contains("items=1") && requests[0].contains("deltas=0"));
    assert!(requests[1].contains("first_delta_ms=") && requests[1].contains("deltas=5"));
    let tools = line("agent.tool");
    assert_eq!(tools.len(), 2);
    // A name the model made up is its output, not ours to log.
    assert!(
        tools[1].contains("tool=\"unregistered\"") && tools[1].contains("outcome=\"unavailable\"")
    );
    // A tool runs after its request closed: its parent is the run, not the request.
    assert!(tools[0].contains("agent.run{") && !tools[0].contains("agent.request{"));
    assert!(tools[0].contains("tool=\"echo\"") && tools[0].contains("outcome=\"ok\""));
    let runs = line("agent.run");
    assert!(runs[0].contains("requests=2") && runs[0].contains("tool_calls=2"));
    assert!(runs[0].contains("outcome=\"completed\""));
    assert!(!log.contains("private"), "{log}");
}
