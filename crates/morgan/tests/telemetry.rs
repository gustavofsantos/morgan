//! `morgan mcp` with telemetry on: stdout stays protocol-only and each tool call leaves a span.
#![cfg(feature = "dev-telemetry")]

use std::{
    io::{BufRead, BufReader, Write},
    process::{Command, Stdio},
};

use morgan_core::DATA_DIR_ENV;
use serde_json::{Value, json};

#[test]
fn mcp_stdout_is_protocol_only_and_tool_call_is_traced() {
    let data = tempfile::tempdir().unwrap();
    let telemetry = tempfile::tempdir().unwrap();
    let mut child = Command::new(env!("CARGO_BIN_EXE_morgan"))
        .arg("mcp")
        .env(DATA_DIR_ENV, data.path())
        .env("MORGAN_TELEMETRY_DIR", telemetry.path())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut input = child.stdin.take().unwrap();
    for message in [
        json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{
            "protocolVersion":"2025-11-25","clientInfo":{"name":"telemetry-test","version":"1"},"capabilities":{}}}),
        json!({"jsonrpc":"2.0","method":"notifications/initialized"}),
        json!({"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"health","arguments":{}}}),
    ] {
        writeln!(input, "{message}").unwrap();
    }
    // Closing stdin ends the server; it flushes telemetry on the way out.
    drop(input);

    let stdout_lines: Vec<String> = BufReader::new(child.stdout.take().unwrap())
        .lines()
        .map(Result::unwrap)
        .collect();
    assert!(child.wait().unwrap().success());
    assert!(!stdout_lines.is_empty());
    for line in &stdout_lines {
        let message: Value =
            serde_json::from_str(line).unwrap_or_else(|_| panic!("not JSON on stdout: {line}"));
        assert_eq!(message["jsonrpc"], "2.0", "not a protocol message: {line}");
    }

    let events: Vec<Value> = std::fs::read_dir(telemetry.path())
        .unwrap()
        .flat_map(|entry| {
            std::fs::read_to_string(entry.unwrap().path())
                .unwrap()
                .lines()
                .map(str::to_owned)
                .collect::<Vec<_>>()
        })
        .map(|line| serde_json::from_str(&line).unwrap())
        .collect();
    let span = events
        .iter()
        .find(|event| event["name"] == "mcp.tool_call" && event["tool"] == "health")
        .unwrap_or_else(|| panic!("no tool span in {events:?}"));
    assert_eq!(span["kind"], "span");
    assert_eq!(span["outcome"], "ok");
    assert_eq!(span["process"], "mcp");
    assert!(span["duration_ms"].is_number());
    for key in ["ts", "level", "pid", "session", "target"] {
        assert!(span.get(key).is_some(), "missing {key}");
    }
}
