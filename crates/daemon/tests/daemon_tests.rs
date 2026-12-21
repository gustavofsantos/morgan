use std::path::Path;
use std::time::Duration;

use morgan_daemon::{Exit, Options, is_newer, run};
use morgan_protocol::paths::RuntimePaths;
use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader, Lines};
use tokio::net::UnixStream;
use tokio::net::unix::{OwnedReadHalf, OwnedWriteHalf};

struct Client {
    lines: Lines<BufReader<OwnedReadHalf>>,
    write: OwnedWriteHalf,
}

impl Client {
    async fn connect(socket: &Path, hello: Value) -> (Self, Value) {
        let mut stream = None;
        for _ in 0..100 {
            if let Ok(found) = UnixStream::connect(socket).await {
                stream = Some(found);
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        let (read, write) = stream.expect("the daemon never listened").into_split();
        let mut client = Self {
            lines: BufReader::new(read).lines(),
            write,
        };
        client.send(hello).await;
        let welcome = client.next().await;
        (client, welcome)
    }

    async fn send(&mut self, value: Value) {
        let mut line = value.to_string();
        line.push('\n');
        self.write.write_all(line.as_bytes()).await.unwrap();
    }

    async fn next(&mut self) -> Value {
        let line = tokio::time::timeout(Duration::from_secs(5), self.lines.next_line())
            .await
            .unwrap()
            .unwrap()
            .unwrap();
        serde_json::from_str(&line).unwrap()
    }

    async fn reply(&mut self, id: u64) -> Value {
        loop {
            let message = self.next().await;
            if message["type"] == "reply" && message["id"] == json!(id) {
                return message;
            }
        }
    }
}

fn hello(client: &str, version: &str) -> Value {
    json!({"protocol": morgan_protocol::PROTOCOL_VERSION, "version": version, "client": client})
}

fn app_hello() -> Value {
    hello("app", morgan_protocol::BUILD)
}

fn options(dir: &Path, idle_ms: u64) -> Options {
    Options {
        paths: RuntimePaths::new(dir),
        idle: Duration::from_millis(idle_ms),
    }
}

#[tokio::test]
async fn the_app_sends_commands_and_hears_every_change() {
    let dir = tempfile::tempdir().unwrap();
    let options = options(dir.path(), 300);
    let socket = options.paths.socket();
    let daemon = tokio::spawn(run(options.clone()));

    let (mut app, welcome) = Client::connect(&socket, app_hello()).await;
    assert_eq!(welcome["welcome"], "ok");
    let (mut agent, _) = Client::connect(&socket, app_hello()).await;

    app.send(json!({"id": 1, "cmd": "createBoard", "args": {"title": "Lançamento", "layout": "whiteboard"}}))
        .await;
    let created = app.reply(1).await;
    assert_eq!(created["ok"]["value"]["title"], "Lançamento");
    let event = agent.next().await;
    assert_eq!(event["type"], "event");
    assert_eq!(event["event"]["boards"][0], created["ok"]["value"]["id"]);

    app.send(json!({"id": 2, "cmd": "read", "args": {"uri": "morgan://board/nope"}}))
        .await;
    assert_eq!(app.reply(2).await["error"]["code"], "not_found");
    app.send(json!({"id": 3, "cmd": "explode"})).await;
    assert_eq!(app.reply(3).await["error"]["code"], "invalid");

    // A second daemon finds the lock taken.
    assert_eq!(run(options.clone()).await.unwrap(), Exit::AlreadyRunning);

    drop(app);
    drop(agent);
    assert_eq!(daemon.await.unwrap().unwrap(), Exit::Idle);
    assert!(!socket.exists());

    // Nothing is lost: a new daemon reads the same file.
    let daemon = tokio::spawn(run(options.clone()));
    let (mut app, _) = Client::connect(&socket, app_hello()).await;
    app.send(json!({"id": 1, "cmd": "listBoards"})).await;
    assert_eq!(app.reply(1).await["ok"][0]["title"], "Lançamento");
    drop(app);
    assert_eq!(daemon.await.unwrap().unwrap(), Exit::Idle);
}

#[tokio::test]
async fn the_app_adds_and_removes_addenda() {
    let dir = tempfile::tempdir().unwrap();
    let options = options(dir.path(), 300);
    let socket = options.paths.socket();
    let daemon = tokio::spawn(run(options.clone()));
    let (mut app, _) = Client::connect(&socket, app_hello()).await;

    app.send(
        json!({"id": 1, "cmd": "createBoard", "args": {"title": "Verão", "layout": "whiteboard"}}),
    )
    .await;
    let board = app.reply(1).await["ok"]["value"]["id"].clone();
    app.send(json!({"id": 2, "cmd": "createNote", "args": {"board": board, "note": {"text": "Política"}}}))
        .await;
    let note = app.reply(2).await["ok"]["value"]["id"].clone();
    app.send(json!({"id": 3, "cmd": "addAddendum", "args": {"note": note, "text": "PR #12"}}))
        .await;
    let added = app.reply(3).await;
    assert_eq!(added["ok"]["value"]["text"], "PR #12");
    let addendum = added["ok"]["value"]["id"].clone();
    app.send(json!({"id": 4, "cmd": "openBoard", "args": {"board": board}}))
        .await;
    let content = app.reply(4).await;
    assert_eq!(content["ok"]["notes"][0]["addenda"][0]["id"], addendum);
    app.send(json!({"id": 5, "cmd": "removeAddendum", "args": {"addendum": addendum}}))
        .await;
    assert!(app.reply(5).await["ok"]["value"]["archivedAt"].is_number());

    drop(app);
    assert_eq!(daemon.await.unwrap().unwrap(), Exit::Idle);
}

#[tokio::test]
async fn old_clients_are_refused_and_new_ones_replace_the_daemon() {
    let dir = tempfile::tempdir().unwrap();
    let options = options(dir.path(), 60_000);
    let socket = options.paths.socket();
    let daemon = tokio::spawn(run(options));

    let (_, refused) = Client::connect(
        &socket,
        json!({"protocol": 0, "version": "0.0.1", "client": "app"}),
    )
    .await;
    assert_eq!(refused["welcome"], "refused");
    assert_eq!(refused["message"], "Atualize o Morgan");

    let (_, outdated) = Client::connect(&socket, hello("mcp", "99.0.0")).await;
    assert_eq!(outdated["welcome"], "outdated");
    assert_eq!(daemon.await.unwrap().unwrap(), Exit::Outdated);
}

#[tokio::test]
async fn a_later_build_of_the_same_version_replaces_the_daemon() {
    let dir = tempfile::tempdir().unwrap();
    let options = options(dir.path(), 60_000);
    let socket = options.paths.socket();
    let daemon = tokio::spawn(run(options));
    let (_, same) = Client::connect(&socket, app_hello()).await;
    assert_eq!(same["welcome"], "ok");
    let later = format!("{}+99999999999", morgan_protocol::VERSION);
    let (_, outdated) = Client::connect(&socket, hello("app", &later)).await;
    assert_eq!(outdated["welcome"], "outdated");
    assert_eq!(daemon.await.unwrap().unwrap(), Exit::Outdated);
}

#[tokio::test]
async fn mcp_connections_speak_mcp() {
    let dir = tempfile::tempdir().unwrap();
    let options = options(dir.path(), 60_000);
    let socket = options.paths.socket();
    tokio::spawn(run(options));

    let (mut mcp, welcome) = Client::connect(&socket, hello("mcp", morgan_protocol::VERSION)).await;
    assert_eq!(welcome["welcome"], "ok");
    mcp.send(
        json!({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {
        "protocolVersion": "2025-06-18", "capabilities": {},
        "clientInfo": {"name": "Claude Code", "version": "2.0"}}}),
    )
    .await;
    let init = mcp.next().await;
    assert_eq!(init["result"]["serverInfo"]["name"], "morgan");
    mcp.send(json!({"jsonrpc": "2.0", "method": "notifications/initialized"}))
        .await;

    let (mut app, _) = Client::connect(&socket, app_hello()).await;
    mcp.send(json!({"jsonrpc": "2.0", "id": 2, "method": "tools/call",
        "params": {"name": "boards_create", "arguments": {"title": "Do agente"}}}))
        .await;
    let result = mcp.next().await;
    assert_eq!(result["result"]["isError"], false);
    let event = app.next().await;
    assert_eq!(event["event"]["change"]["author"]["name"], "Claude Code");

    let board = event["event"]["boards"][0].as_str().unwrap().to_owned();
    mcp.send(json!({"jsonrpc": "2.0", "id": 3, "method": "tools/call",
        "params": {"name": "token_acquire", "arguments": {"board": board}}}))
        .await;
    mcp.next().await;
    let work = app.next().await;
    assert_eq!(work["type"], "work");
    assert_eq!(work["work"]["board"], board.as_str());
    drop(mcp);
    let ended = app.next().await;
    assert!(ended["work"]["endedAt"].is_number(), "{ended}");
}

#[test]
fn versions_compare_by_number() {
    assert!(is_newer("0.10.0", "0.9.3"));
    assert!(is_newer("1.0.0", "0.99.99"));
    assert!(!is_newer("0.2.0", "0.2.0"));
    assert!(!is_newer("0.2.0-beta", "0.2.1"));
    assert!(is_newer("0.2.0+1766080001", "0.2.0+1766080000"));
    assert!(is_newer("0.2.0+1766080000", "0.2.0"));
    assert!(is_newer("0.3.0+1", "0.2.0+1766080000"));
}

#[test]
fn options_read_the_idle_time() {
    let options = Options::new(RuntimePaths::new("/tmp/x"));
    assert!(options.idle >= Duration::from_secs(1));
}

/// A stand-in for `claude -p`: notes its arguments and the prompt file, takes its time, and answers
/// in its JSON. The command is a template, as the agent's settings keep it.
fn fake_agent(dir: &Path) -> String {
    let script = dir.join("fake-claude");
    let body = format!(
        "#!/bin/sh\necho \"$@\" | tr '\\n' ' ' >> {calls}\ncat \"$MORGAN_PROMPT_FILE\" | tr '\\n' ' ' >> {calls}\necho \" key=$MORGAN_KEY gate=$MORGAN_GATE_CLAUDE\" >> {calls}\nsleep 0.4\necho '{{\"result\":\"On it.\",\"session_id\":\"s-42\"}}'\n",
        calls = dir.join("calls.txt").display()
    );
    std::fs::write(&script, body).unwrap();
    std::fs::set_permissions(&script, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    format!(
        "{} -p \"$MORGAN_PROMPT\"\n{{% if session %}}--resume \"$MORGAN_SESSION\"{{% else %}}--append-system-prompt \"$MORGAN_INSTRUCTIONS\"{{% endif %}}",
        script.display()
    )
}

async fn wait_for_messages(app: &mut Client, id: &mut u64, count: u64) -> Value {
    for _ in 0..100 {
        *id += 1;
        app.send(json!({"id": *id, "cmd": "listThreads", "args": {}}))
            .await;
        let threads = app.reply(*id).await;
        if threads["ok"][0]["count"] == json!(count) {
            return threads["ok"][0].clone();
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    panic!("the agent never answered");
}

#[tokio::test]
async fn a_message_runs_the_agent_once_and_resumes_its_session() {
    let dir = tempfile::tempdir().unwrap();
    let options = options(dir.path(), 300);
    let socket = options.paths.socket();
    let daemon = tokio::spawn(run(options.clone()));
    let (mut app, _) = Client::connect(&socket, app_hello()).await;
    let agent = json!({"name": "Agent A", "mailbox": "billing-api", "command": fake_agent(dir.path()), "repositories": [dir.path()]});
    app.send(json!({"id": 1, "cmd": "createAgent", "args": {"agent": agent}}))
        .await;
    let agent = app.reply(1).await["ok"]["value"]["id"].clone();
    app.send(json!({"id": 2, "cmd": "postMessage", "args": {"agent": "billing-api", "subject": "Refunds", "body": "Check the refund"}}))
        .await;
    let thread = app.reply(2).await["ok"]["value"]["threadId"].clone();
    let mut id = 2;
    let summary = wait_for_messages(&mut app, &mut id, 2).await;
    assert_eq!(summary["last"]["body"], "On it.");
    assert_eq!(summary["last"]["author"]["name"], "Agent A");
    assert_eq!(summary["needsYou"], true);

    app.send(json!({"id": 50, "cmd": "postMessage", "args": {"agent": agent, "thread": thread, "body": "And the invoice"}}))
        .await;
    app.reply(50).await;
    // The daemon stays up while the agent runs, though nobody is connected.
    drop(app);
    assert_eq!(daemon.await.unwrap().unwrap(), Exit::Idle);
    let gate = std::fs::read_to_string(dir.path().join("gates/claude.json")).unwrap();
    assert!(gate.contains("request park --hook claude"), "{gate}");
    let calls = std::fs::read_to_string(dir.path().join("calls.txt")).unwrap();
    assert!(
        calls.contains("gate=") && calls.contains("gates/claude.json"),
        "{calls}"
    );
    let calls: Vec<&str> = calls.lines().collect();
    assert_eq!(calls.len(), 2);
    assert!(calls[0].contains("--append-system-prompt"), "{}", calls[0]);
    assert!(calls[1].contains("--resume s-42"), "{}", calls[1]);
    assert!(calls[1].contains("And the invoice") && !calls[1].contains("Check the refund"));

    let daemon = tokio::spawn(run(options.clone()));
    let (mut app, _) = Client::connect(&socket, app_hello()).await;
    let mut id = 0;
    wait_for_messages(&mut app, &mut id, 4).await;
    drop(app);
    daemon.await.unwrap().unwrap();
}

#[tokio::test]
async fn a_command_that_does_not_start_answers_in_the_thread() {
    let dir = tempfile::tempdir().unwrap();
    let options = options(dir.path(), 300);
    let socket = options.paths.socket();
    let daemon = tokio::spawn(run(options.clone()));
    let (mut app, _) = Client::connect(&socket, app_hello()).await;
    let agent = json!({"name": "Agent A", "mailbox": "ops", "command": "/nowhere/claude"});
    app.send(json!({"id": 1, "cmd": "createAgent", "args": {"agent": agent}}))
        .await;
    app.reply(1).await;
    app.send(json!({"id": 2, "cmd": "postMessage", "args": {"agent": "#ops", "subject": "Deploy", "body": "Go"}}))
        .await;
    app.reply(2).await;
    let mut id = 2;
    let summary = wait_for_messages(&mut app, &mut id, 2).await;
    let body = summary["last"]["body"].as_str().unwrap();
    assert!(body.starts_with("The run failed (exit code 127)"), "{body}");
    assert!(body.contains("/nowhere/claude"), "{body}");
    assert!(body.contains("Advanced"), "{body}");
    assert!(!body.contains("job control"), "{body}");
    drop(app);
    daemon.await.unwrap().unwrap();
}

#[tokio::test]
async fn a_command_that_fails_silently_says_how_it_ended() {
    let dir = tempfile::tempdir().unwrap();
    let options = options(dir.path(), 300);
    let socket = options.paths.socket();
    let daemon = tokio::spawn(run(options.clone()));
    let (mut app, _) = Client::connect(&socket, app_hello()).await;
    let agent = json!({"name": "Agent A", "mailbox": "ops", "command": "false"});
    app.send(json!({"id": 1, "cmd": "createAgent", "args": {"agent": agent}}))
        .await;
    app.reply(1).await;
    app.send(json!({"id": 2, "cmd": "postMessage", "args": {"agent": "#ops", "subject": "Deploy", "body": "Go"}}))
        .await;
    app.reply(2).await;
    let mut id = 2;
    let summary = wait_for_messages(&mut app, &mut id, 2).await;
    let body = summary["last"]["body"].as_str().unwrap();
    assert_eq!(body, "The run failed (exit code 1) and printed nothing.");
    drop(app);
    daemon.await.unwrap().unwrap();
}

#[tokio::test]
async fn the_settings_test_runs_the_command_while_other_commands_flow() {
    let dir = tempfile::tempdir().unwrap();
    let options = options(dir.path(), 300);
    let socket = options.paths.socket();
    let daemon = tokio::spawn(run(options.clone()));
    let (mut app, _) = Client::connect(&socket, app_hello()).await;
    let agent = json!({"name": "Agent A", "mailbox": "ops", "command": fake_agent(dir.path())});
    app.send(json!({"id": 1, "cmd": "testAgent", "args": {"agent": agent}}))
        .await;
    // The test takes its time; a command sent after it is answered first.
    app.send(json!({"id": 2, "cmd": "listThreads", "args": {}}))
        .await;
    let first = app.next().await;
    assert_eq!(first["id"], 2, "{first}");
    let test = app.reply(1).await["ok"].clone();
    assert_eq!(test["ok"], true, "{test}");
    assert_eq!(test["answer"], "On it.");
    assert_eq!(test["session"], "s-42");
    assert!(test["program"].as_str().unwrap().ends_with("fake-claude"));
    assert!(test["found"].as_str().unwrap().ends_with("fake-claude"));
    assert!(test["pathEntries"].as_u64().unwrap() > 0, "{test}");
    // Nothing was written: no thread, no agent.
    app.send(json!({"id": 3, "cmd": "listThreads", "args": {}}))
        .await;
    assert_eq!(app.reply(3).await["ok"], json!([]));
    let calls = std::fs::read_to_string(dir.path().join("calls.txt")).unwrap();
    assert!(calls.contains("Test ok"), "{calls}");

    app.send(json!({"id": 4, "cmd": "testAgent", "args": {"agent": {"name": "B", "mailbox": "b", "command": "/nowhere/claude"}}}))
        .await;
    let test = app.reply(4).await["ok"].clone();
    assert_eq!(test["ok"], false);
    assert!(
        test["failure"].as_str().unwrap().contains("Advanced"),
        "{test}"
    );
    assert_eq!(test["found"], Value::Null);
    drop(app);
    daemon.await.unwrap().unwrap();
}
