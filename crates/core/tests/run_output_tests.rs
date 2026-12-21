//! How a run's output is read, for Claude Code, Cursor CLI, opencode and plain text.

use morgan_core::parse_reply;
use morgan_protocol::{AgentOutput, OutputFormat};

fn output(format: OutputFormat, answer: &str, session: &str, failed: &str) -> AgentOutput {
    AgentOutput {
        format,
        answer: answer.into(),
        session: session.into(),
        failed: failed.into(),
    }
}

#[test]
fn json_is_found_after_what_a_shell_printed_first() {
    let claude = AgentOutput::default();
    let reply = parse_reply(
        &claude,
        None,
        "Welcome to fish\n{\"result\":\"Triage done\",\n\"session_id\":\"5c1e\"}\n",
        "",
    );
    assert_eq!(reply.text, "Triage done");
    assert_eq!(reply.session.as_deref(), Some("5c1e"));
    assert!(!reply.failed);
}

#[test]
fn json_lines_take_the_last_answer_and_paths_go_into_arrays() {
    let opencode = output(
        OutputFormat::Lines,
        "part.content.0.text",
        "sessionID",
        "error",
    );
    let printed = "{\"sessionID\":\"ses_1\"}\n{\"part\":{\"content\":[{\"text\":\"Lendo os logs\"}]}}\nnot json\n{\"part\":{\"content\":[{\"text\":\"Duplicado do SUP-090\"}]}}\n";
    let reply = parse_reply(&opencode, None, printed, "");
    assert_eq!(reply.text, "Duplicado do SUP-090");
    assert_eq!(reply.session.as_deref(), Some("ses_1"));
    let failed = parse_reply(&opencode, None, "{\"error\":\"quota\"}\n", "");
    assert!(failed.failed);
}

#[test]
fn text_is_the_answer_and_keeps_no_session() {
    let plain = output(OutputFormat::Text, "", "", "");
    let reply = parse_reply(&plain, None, "  Tudo certo.\n", "");
    assert_eq!((reply.text.as_str(), reply.session), ("Tudo certo.", None));
    assert!(parse_reply(&plain, None, "   ", "").failed);
    assert!(parse_reply(&plain, Some("exit code 2"), "partial", "").failed);
}

#[test]
fn an_empty_or_missing_path_finds_nothing() {
    let nowhere = output(OutputFormat::Json, "", "", "");
    assert!(parse_reply(&nowhere, None, "{\"result\":\"x\"}", "").failed);
    let deep = output(OutputFormat::Json, "a.b.9", "", "");
    assert!(parse_reply(&deep, None, "{\"a\":{\"b\":[1]}}", "").failed);
    let flagged = output(OutputFormat::Json, "result", "", "status");
    assert!(
        parse_reply(
            &flagged,
            None,
            "{\"result\":\"x\",\"status\":\"error\"}",
            ""
        )
        .failed
    );
    assert!(!parse_reply(&flagged, None, "{\"result\":\"x\",\"status\":\"\"}", "").failed);
    assert!(!parse_reply(&flagged, None, "{\"result\":\"x\",\"status\":null}", "").failed);
    assert!(parse_reply(&flagged, None, "{\"result\":\"x\",\"status\":1}", "").failed);
}
