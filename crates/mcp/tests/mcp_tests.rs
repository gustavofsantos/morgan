use std::sync::{Arc, Mutex};

use morgan_core::{Core, Ctx, NoEvents};
use morgan_mcp::{MorganMcp, SharedCore};
use morgan_protocol::Author;
use morgan_store_sqlite::SqliteStore;
use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

struct Peer {
    write: tokio::io::WriteHalf<tokio::io::DuplexStream>,
    read: BufReader<tokio::io::ReadHalf<tokio::io::DuplexStream>>,
    next: u64,
}

impl Peer {
    async fn send(&mut self, message: Value) {
        let mut line = message.to_string();
        line.push('\n');
        self.write.write_all(line.as_bytes()).await.unwrap();
    }

    async fn request(&mut self, method: &str, params: Value) -> Value {
        self.next += 1;
        let id = self.next;
        self.send(json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params}))
            .await;
        loop {
            let mut line = String::new();
            self.read.read_line(&mut line).await.unwrap();
            let message: Value = serde_json::from_str(&line).unwrap();
            if message["id"] == json!(id) {
                return message;
            }
        }
    }

    async fn tool(&mut self, name: &str, arguments: Value) -> Value {
        let reply = self
            .request("tools/call", json!({"name": name, "arguments": arguments}))
            .await;
        reply["result"].clone()
    }
}

async fn connect(core: SharedCore, client: Option<&str>) -> Peer {
    let (ours, theirs) = tokio::io::duplex(1 << 16);
    let (read, write) = tokio::io::split(theirs);
    tokio::spawn(MorganMcp::new(core, "conn-7").serve(read, write));
    let (read, write) = tokio::io::split(ours);
    let mut peer = Peer {
        write,
        read: BufReader::new(read),
        next: 0,
    };
    let info = match client {
        Some(name) => json!({"name": name, "version": "1.0.0"}),
        None => json!({"name": "", "version": "1.0.0"}),
    };
    let init = peer
        .request(
            "initialize",
            json!({"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": info}),
        )
        .await;
    assert_eq!(init["result"]["serverInfo"]["name"], "morgan");
    peer.send(json!({"jsonrpc": "2.0", "method": "notifications/initialized"}))
        .await;
    peer
}

fn core() -> SharedCore {
    Arc::new(Mutex::new(Core::new(
        Box::new(SqliteStore::in_memory().unwrap()),
        Box::new(NoEvents),
    )))
}

fn body(result: &Value) -> Value {
    serde_json::from_str(result["content"][0]["text"].as_str().unwrap()).unwrap()
}

#[tokio::test]
async fn an_agent_creates_lists_and_reads_boards_under_its_name() {
    let core = core();
    let mut peer = connect(core.clone(), Some("Claude Code")).await;
    let tools = peer.request("tools/list", json!({})).await;
    let names: Vec<&str> = tools["result"]["tools"]
        .as_array()
        .unwrap()
        .iter()
        .map(|tool| tool["name"].as_str().unwrap())
        .collect();
    assert_eq!(
        names,
        [
            "read",
            "boards_list",
            "search",
            "boards_create",
            "note_create",
            "note_update",
            "line_create",
            "archive"
        ]
    );

    let created = peer
        .tool(
            "boards_create",
            json!({"title": "Redesenho do checkout", "layout": "taskboard"}),
        )
        .await;
    assert_eq!(created["isError"], false);
    let created = body(&created);
    assert_eq!(created["change"]["author"]["name"], "Claude Code");
    assert_eq!(created["change"]["connection"], "conn-7");
    let address = created["value"]["address"].as_str().unwrap().to_owned();

    let listed = body(&peer.tool("boards_list", json!({})).await);
    assert_eq!(listed[0]["title"], "Redesenho do checkout");
    let read = body(&peer.tool("read", json!({"uri": address})).await);
    assert_eq!(read["kind"], "board");
    assert_eq!(read["board"]["columns"].as_array().unwrap().len(), 4);

    let boards = core.lock().unwrap().list_boards(&Ctx::person()).unwrap();
    assert_eq!(boards.len(), 1);
}

#[tokio::test]
async fn mistakes_come_back_as_tool_errors() {
    let mut peer = connect(core(), None).await;
    let missing = peer
        .tool("read", json!({"uri": "morgan://board/nope"}))
        .await;
    assert_eq!(missing["isError"], true);
    let no_arg = peer.tool("read", json!({})).await;
    assert!(
        no_arg["content"][0]["text"]
            .as_str()
            .unwrap()
            .contains("uri")
    );
    let bad_layout = peer
        .tool("boards_create", json!({"title": "x", "layout": "grid"}))
        .await;
    assert_eq!(bad_layout["isError"], true);
    let unknown = peer
        .request("tools/call", json!({"name": "nope", "arguments": {}}))
        .await;
    assert!(unknown["error"].is_object());

    let created = body(&peer.tool("boards_create", json!({"title": "y"})).await);
    assert_eq!(
        created["change"]["author"],
        json!({"kind": "agent", "name": "Agente"})
    );
    assert_eq!(created["value"]["layout"], "whiteboard");
    let _ = Author::Person;
}

#[tokio::test]
async fn an_agent_writes_notes_and_lines_by_address() {
    let core = core();
    let mut peer = connect(core.clone(), Some("Cursor")).await;
    let board =
        body(&peer.tool("boards_create", json!({"title": "Loja"})).await)["value"]["address"]
            .as_str()
            .unwrap()
            .to_owned();

    let first = body(
        &peer
            .tool(
                "note_create",
                json!({"board": board, "text": "Política de devoluções"}),
            )
            .await,
    );
    assert_eq!(first["value"]["color"], "blue");
    assert_eq!(
        (first["value"]["x"].clone(), first["value"]["y"].clone()),
        (json!(0.0), json!(0.0))
    );
    let second = body(
        &peer
            .tool(
                "note_create",
                json!({"board": board, "text": "Frete grátis", "color": "green"}),
            )
            .await,
    );
    assert_eq!(second["value"]["y"], 88.0);
    let placed = body(
        &peer
            .tool(
                "note_create",
                json!({"board": board, "text": "Aqui", "x": 500, "y": -40}),
            )
            .await,
    );
    assert_eq!(placed["value"]["x"], 500.0);

    let from = first["value"]["address"].as_str().unwrap();
    let to = second["value"]["id"].as_str().unwrap();
    let line = body(
        &peer
            .tool("line_create", json!({"from": from, "to": to}))
            .await,
    );
    assert_eq!(line["value"]["boardId"], first["value"]["boardId"]);

    let updated = body(
        &peer
            .tool(
                "note_update",
                json!({"note": from, "text": "Política de trocas", "x": 10}),
            )
            .await,
    );
    assert_eq!(updated["value"]["text"], "Política de trocas");
    assert_eq!(updated["value"]["color"], "blue");

    let found = body(
        &peer
            .tool("search", json!({"query": "politica", "board": board}))
            .await,
    );
    assert_eq!(found["notes"].as_array().unwrap().len(), 1);
    assert_eq!(found["notes"][0]["boardTitle"], "Loja");
    let boards = body(&peer.tool("search", json!({"query": "loj"})).await);
    assert_eq!(boards["boards"][0]["title"], "Loja");

    let archived = peer
        .tool("archive", json!({"uri": placed["value"]["address"]}))
        .await;
    assert_eq!(archived["isError"], false);
    let read = body(&peer.tool("read", json!({"uri": board})).await);
    assert_eq!(read["notes"].as_array().unwrap().len(), 2);
    assert_eq!(read["lines"].as_array().unwrap().len(), 1);
}

#[tokio::test]
async fn wrong_addresses_and_colours_are_refused() {
    let mut peer = connect(core(), Some("Cursor")).await;
    let board =
        body(&peer.tool("boards_create", json!({"title": "Loja"})).await)["value"]["address"]
            .as_str()
            .unwrap()
            .to_owned();
    let wrong_kind = peer
        .tool(
            "note_create",
            json!({"board": "morgan://note/x", "text": "a"}),
        )
        .await;
    assert_eq!(wrong_kind["isError"], true);
    let bad_address = peer
        .tool("note_update", json!({"note": "morgan://note/"}))
        .await;
    assert_eq!(bad_address["isError"], true);
    let bad_colour = peer
        .tool(
            "note_create",
            json!({"board": board, "text": "a", "color": "red"}),
        )
        .await;
    assert!(
        bad_colour["content"][0]["text"]
            .as_str()
            .unwrap()
            .contains("cor")
    );
    let no_note = peer
        .tool(
            "line_create",
            json!({"from": "morgan://note/nope", "to": "x"}),
        )
        .await;
    assert_eq!(no_note["isError"], true);
}

#[tokio::test]
async fn boards_are_resources() {
    let mut peer = connect(core(), Some("Claude Code")).await;
    let board =
        body(&peer.tool("boards_create", json!({"title": "Loja"})).await)["value"]["address"]
            .as_str()
            .unwrap()
            .to_owned();
    let listed = peer.request("resources/list", json!({})).await;
    assert_eq!(listed["result"]["resources"][0]["uri"], board);
    assert_eq!(listed["result"]["resources"][0]["name"], "Loja");
    let templates = peer.request("resources/templates/list", json!({})).await;
    assert_eq!(
        templates["result"]["resourceTemplates"][1]["uriTemplate"],
        "morgan://note/{id}"
    );
    let read = peer.request("resources/read", json!({"uri": board})).await;
    let text = read["result"]["contents"][0]["text"].as_str().unwrap();
    assert!(text.contains("\"title\": \"Loja\""), "{text}");
    let missing = peer
        .request("resources/read", json!({"uri": "morgan://board/nope"}))
        .await;
    assert!(missing["error"].is_object());
}
