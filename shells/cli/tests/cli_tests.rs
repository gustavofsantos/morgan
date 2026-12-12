//! The real binary, end to end: `morgan mcp` starts the daemon by itself, writes, and a second
//! session reads what the first wrote after the daemon is killed.

use std::io::{BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::time::Duration;

use serde_json::{Value, json};

const MORGAN: &str = env!("CARGO_BIN_EXE_morgan");

struct Session {
    child: Child,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
}

impl Session {
    fn start(home: &std::path::Path) -> Self {
        let mut child = Command::new(MORGAN)
            .arg("mcp")
            .env("MORGAN_HOME", home)
            .env("MORGAN_IDLE_SECS", "2")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let stdin = child.stdin.take().unwrap();
        let stdout = BufReader::new(child.stdout.take().unwrap());
        let mut session = Self {
            child,
            stdin,
            stdout,
        };
        let init = session.call(
            1,
            "initialize",
            json!({"protocolVersion": "2025-06-18", "capabilities": {},
                   "clientInfo": {"name": "Claude Code", "version": "2"}}),
        );
        assert_eq!(init["result"]["serverInfo"]["name"], "morgan");
        session.send(json!({"jsonrpc": "2.0", "method": "notifications/initialized"}));
        session
    }

    fn send(&mut self, message: Value) {
        writeln!(self.stdin, "{message}").unwrap();
        self.stdin.flush().unwrap();
    }

    fn call(&mut self, id: u64, method: &str, params: Value) -> Value {
        self.send(json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params}));
        loop {
            let mut line = String::new();
            assert!(
                self.stdout.read_line(&mut line).unwrap() > 0,
                "morgan mcp closed"
            );
            let message: Value = serde_json::from_str(&line).unwrap();
            if message["id"] == json!(id) {
                return message;
            }
        }
    }

    fn tool(&mut self, id: u64, name: &str, arguments: Value) -> Value {
        let reply = self.call(
            id,
            "tools/call",
            json!({"name": name, "arguments": arguments}),
        );
        let text = reply["result"]["content"][0]["text"]
            .as_str()
            .unwrap()
            .to_owned();
        serde_json::from_str(&text).unwrap()
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn daemon_pid(home: &std::path::Path) -> Option<u32> {
    std::fs::read_to_string(home.join("daemon.lock"))
        .ok()?
        .trim()
        .parse()
        .ok()
}

#[test]
fn morgan_mcp_starts_the_daemon_and_nothing_is_lost_when_it_dies() {
    let home = tempfile::tempdir().unwrap();
    let mut first = Session::start(home.path());
    let created = first.tool(
        2,
        "boards_create",
        json!({"title": "Lançamento da liquidação de verão"}),
    );
    assert_eq!(created["change"]["author"]["name"], "Claude Code");
    drop(first);

    if let Some(pid) = daemon_pid(home.path()) {
        Command::new("kill")
            .args(["-9", &pid.to_string()])
            .status()
            .unwrap();
        std::thread::sleep(Duration::from_millis(200));
    }

    let mut second = Session::start(home.path());
    let listed = second.tool(2, "boards_list", json!({}));
    assert_eq!(listed[0]["title"], "Lançamento da liquidação de verão");
}

#[test]
fn version_and_help() {
    let version = Command::new(MORGAN).arg("--version").output().unwrap();
    assert!(String::from_utf8_lossy(&version.stdout).starts_with("morgan "));
    let help = Command::new(MORGAN).output().unwrap();
    assert!(String::from_utf8_lossy(&help.stdout).contains("morgan mcp"));
    let bad = Command::new(MORGAN).arg("nope").output().unwrap();
    assert_eq!(bad.status.code(), Some(2));
}
