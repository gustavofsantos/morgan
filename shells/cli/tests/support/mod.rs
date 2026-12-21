//! Running the real `morgan` binary, and talking to its daemon as the app does.
#![allow(dead_code)]

use std::io::{BufRead, BufReader, Write};
use std::os::unix::net::UnixStream;
use std::path::Path;
use std::process::{Command, Output, Stdio};
use std::time::Duration;

use serde_json::{Value, json};

pub const MORGAN: &str = env!("CARGO_BIN_EXE_morgan");

pub fn morgan(home: &Path, args: &[&str], stdin: Option<&str>) -> Output {
    let mut child = Command::new(MORGAN)
        .args(args)
        .env("MORGAN_HOME", home)
        .env("MORGAN_IDLE_SECS", "3")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    let mut input = child.stdin.take().unwrap();
    if let Some(text) = stdin {
        input.write_all(text.as_bytes()).unwrap();
    }
    drop(input);
    child.wait_with_output().unwrap()
}

pub fn line(output: &Output) -> Value {
    serde_json::from_str(String::from_utf8_lossy(&output.stdout).trim()).unwrap()
}

/// Creates an agent the way the app does: only the person creates agents.
pub fn create_agent(home: &Path, mailbox: &str) {
    let mut stream = None;
    for _ in 0..100 {
        if let Ok(found) = UnixStream::connect(home.join("morgan.sock")) {
            stream = Some(found);
            break;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    let mut stream = stream.expect("the daemon never listened");
    let mut read = BufReader::new(stream.try_clone().unwrap());
    let hello = json!({"protocol": morgan_protocol::PROTOCOL_VERSION, "version": morgan_protocol::BUILD, "client": "app"});
    writeln!(stream, "{hello}").unwrap();
    let mut answer = String::new();
    read.read_line(&mut answer).unwrap();
    let agent = json!({"name": "Triage agent", "mailbox": mailbox, "command": "/bin/false"});
    writeln!(
        stream,
        "{}",
        json!({"id": 1, "cmd": "createAgent", "args": {"agent": agent}})
    )
    .unwrap();
    loop {
        answer.clear();
        read.read_line(&mut answer).unwrap();
        let message: Value = serde_json::from_str(&answer).unwrap();
        if message["type"] == "reply" {
            assert!(message["ok"].is_object(), "{message}");
            return;
        }
    }
}

/// `morgan` with variables of its own, as a run of an agent has them.
pub fn morgan_with(home: &Path, args: &[&str], stdin: &str, vars: &[(&str, &str)]) -> Output {
    let mut child = Command::new(MORGAN)
        .args(args)
        .env("MORGAN_HOME", home)
        .env("MORGAN_IDLE_SECS", "3")
        .envs(vars.iter().copied())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    child
        .stdin
        .take()
        .unwrap()
        .write_all(stdin.as_bytes())
        .unwrap();
    child.wait_with_output().unwrap()
}

/// One command of the app protocol, as the person.
pub fn app(home: &Path, cmd: &str, args: Value) -> Value {
    let stream = UnixStream::connect(home.join("morgan.sock")).unwrap();
    let mut write = stream.try_clone().unwrap();
    let mut read = BufReader::new(stream);
    let hello = json!({"protocol": morgan_protocol::PROTOCOL_VERSION, "version": morgan_protocol::BUILD, "client": "app"});
    writeln!(write, "{hello}").unwrap();
    let mut answer = String::new();
    read.read_line(&mut answer).unwrap();
    writeln!(write, "{}", json!({"id": 1, "cmd": cmd, "args": args})).unwrap();
    loop {
        answer.clear();
        read.read_line(&mut answer).unwrap();
        let message: Value = serde_json::from_str(&answer).unwrap();
        if message["type"] == "reply" {
            return message;
        }
    }
}
