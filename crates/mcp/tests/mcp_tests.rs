use std::sync::{Arc, Mutex};

use morgan_core::{Core, Ctx, NoEvents};
use morgan_mcp::{MorganMcp, SharedCore};
use morgan_protocol::{Author, Layout};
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
    connect_as(core, client, "conn-7").await
}

async fn connect_as(core: SharedCore, client: Option<&str>, connection: &str) -> Peer {
    let (ours, theirs) = tokio::io::duplex(1 << 16);
    let (read, write) = tokio::io::split(theirs);
    tokio::spawn(MorganMcp::new(core, connection).serve(read, write));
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

fn said(result: &Value) -> &str {
    result["content"][0]["text"].as_str().unwrap()
}

async fn note(peer: &mut Peer, arguments: Value) -> Value {
    body(&peer.tool("note_create", arguments).await)
}

async fn token(peer: &mut Peer, board: &str) -> String {
    let token = body(&peer.tool("token_acquire", json!({"board": board})).await);
    token["token"].as_str().unwrap().to_owned()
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
            "diagram_read",
            "diagram_apply",
            "token_acquire",
            "token_release",
            "boards_create",
            "note_create",
            "note_update",
            "line_create",
            "archive",
            "task_list",
            "task_create",
            "task_update",
            "task_move",
            "task_from_note",
            "note_add_addendum",
            "note_remove_addendum",
            "task_comment",
            "task_comment_update",
            "task_comment_remove",
            "mailboxes_list",
            "mailbox_threads",
            "mailbox_send",
            "request_park",
            "request_list",
            "request_claim",
            "request_done",
            "request_fail"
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
    assert_eq!(read["board"]["statuses"].as_array().unwrap().len(), 5);
    assert_eq!(read["tasks"], json!([]));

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
    let token = token(&mut peer, &board).await;

    let first = note(
        &mut peer,
        json!({"token": token, "board": board, "text": "Política de devoluções"}),
    )
    .await;
    assert_eq!(first["value"]["color"], "blue");
    assert_eq!(
        (first["value"]["x"].clone(), first["value"]["y"].clone()),
        (json!(0.0), json!(0.0))
    );
    let second = note(
        &mut peer,
        json!({"token": token, "board": board, "text": "Frete grátis", "color": "green"}),
    )
    .await;
    assert_eq!(second["value"]["y"], 88.0);
    let placed = note(
        &mut peer,
        json!({"token": token, "board": board, "text": "Aqui", "x": 500, "y": -40}),
    )
    .await;
    assert_eq!(placed["value"]["x"], 500.0);

    let from = first["value"]["address"].as_str().unwrap();
    let to = second["value"]["id"].as_str().unwrap();
    let line = body(
        &peer
            .tool(
                "line_create",
                json!({"token": token, "from": from, "to": to}),
            )
            .await,
    );
    assert_eq!(line["value"]["boardId"], first["value"]["boardId"]);

    let updated = body(
        &peer
            .tool(
                "note_update",
                json!({"token": token, "note": from, "text": "Política de trocas", "x": 10}),
            )
            .await,
    );
    assert_eq!(
        (&updated["value"]["text"], &updated["value"]["color"]),
        (&json!("Política de trocas"), &json!("blue"))
    );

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
        .tool(
            "archive",
            json!({"token": token, "uri": placed["value"]["address"]}),
        )
        .await;
    assert_eq!(archived["isError"], false);
    let read = body(&peer.tool("read", json!({"uri": board})).await);
    assert_eq!(read["notes"].as_array().unwrap().len(), 2);
    assert_eq!(read["lines"].as_array().unwrap().len(), 1);
    assert!(updated["change"]["work"].is_string());
    assert_eq!(updated["change"]["work"], first["change"]["work"]);
}

#[tokio::test]
async fn agents_share_a_board_and_a_note_is_closed_until_its_token_is_given_back() {
    let core = core();
    let mut cursor = connect_as(core.clone(), Some("Cursor"), "conn-1").await;
    let mut claude = connect_as(core.clone(), Some("Claude Code"), "conn-2").await;
    let board =
        body(&cursor.tool("boards_create", json!({"title": "Loja"})).await)["value"]["address"]
            .as_str()
            .unwrap()
            .to_owned();
    let held = token(&mut cursor, &board).await;
    let created = cursor
        .tool(
            "note_create",
            json!({"token": held, "board": board, "text": "Política de devoluções"}),
        )
        .await;
    let note = body(&created)["value"]["address"]
        .as_str()
        .unwrap()
        .to_owned();
    let mine = token(&mut claude, &board).await;
    let own = claude
        .tool(
            "note_create",
            json!({"token": mine, "board": board, "text": "Frete grátis"}),
        )
        .await;
    assert_eq!(own["isError"], false);
    let refused = claude
        .tool(
            "note_update",
            json!({"token": mine, "note": note, "text": "b"}),
        )
        .await;
    assert_eq!(refused["isError"], true);
    assert!(said(&refused).contains("Cursor"));
    let asked = claude
        .tool("token_acquire", json!({"board": board, "notes": [note]}))
        .await;
    assert!(said(&asked).contains("Cursor"));
    let bad = claude
        .tool("token_acquire", json!({"board": board, "notes": "x"}))
        .await;
    assert_eq!(bad["isError"], true);
    let borrowed = claude
        .tool(
            "note_create",
            json!({"token": held, "board": board, "text": "a"}),
        )
        .await;
    assert!(said(&borrowed).contains("invalid"));

    let released = cursor.tool("token_release", json!({"token": held})).await;
    assert_eq!(released["isError"], false);
    let claimed = body(
        &claude
            .tool("token_acquire", json!({"board": board, "notes": [note]}))
            .await,
    );
    assert_eq!(claimed["token"], mine.as_str());
    assert_eq!(claimed["notes"].as_array().unwrap().len(), 2);
    drop(claude);
    let mut cursor_again = false;
    for _ in 0..50 {
        let asked = cursor
            .tool("token_acquire", json!({"board": board, "notes": [note]}))
            .await;
        if asked["isError"] == false {
            cursor_again = true;
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(10)).await;
    }
    assert!(cursor_again, "a token of a closed connection ends with it");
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
            .contains("color")
    );
    let without = peer
        .tool("note_create", json!({"board": board, "text": "a"}))
        .await;
    assert!(said(&without).contains("token_acquire"));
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

#[tokio::test]
async fn an_agent_makes_a_task_from_a_note_and_moves_it() {
    let core = core();
    let mut peer = connect(core.clone(), Some("Claude Code")).await;
    let (ideas, tasks) = boards(&mut peer).await;
    let on_ideas = token(&mut peer, &ideas).await;
    let created = note(
        &mut peer,
        json!({"token": on_ideas, "board": ideas, "text": "Testar frete grátis\nacima de R$ 300"}),
    )
    .await;
    let note_uri = created["value"]["address"].as_str().unwrap().to_owned();
    let on_tasks = token(&mut peer, &tasks).await;
    let made = peer
        .tool(
            "task_from_note",
            json!({"token": on_tasks, "note": note_uri, "board": tasks}),
        )
        .await;
    assert_eq!(made["isError"], false, "{}", said(&made));
    let made = body(&made)["value"].clone();
    assert_eq!(made["key"], "SUM-1");
    assert_eq!(made["status"], "backlog");
    assert_eq!(made["description"], "acima de R$ 300");
    let uri = made["address"].as_str().unwrap().to_owned();

    let step = |status: &str, position: Value| json!({"token": on_tasks, "task": uri, "status": status, "position": position});
    let moved = body(&peer.tool("task_move", step("done", json!(0))).await);
    assert_eq!(moved["value"]["status"], "done");
    assert!(moved["value"]["closedAt"].is_number());
    let back = body(
        &peer
            .tool("task_move", step("in-progress", Value::Null))
            .await,
    );
    assert!(back["value"]["closedAt"].is_null());
    let bad = peer.tool("task_move", step("in-progress", json!(-1))).await;
    assert_eq!(bad["isError"], true);
    assert!(said(&bad).contains("position"));
    let started = body(
        &peer
            .tool("task_list", json!({"board": tasks, "category": "started"}))
            .await,
    );
    assert_eq!(started["tasks"][0]["key"], "SUM-1");
    assert_eq!(started["tasks"][0]["statusName"], "In Progress");
}

/// A whiteboard and a taskboard, by address.
async fn boards(peer: &mut Peer) -> (String, String) {
    let board = |kind: &str| json!({"title": "Summer sale", "layout": kind});
    let ideas = body(&peer.tool("boards_create", board("whiteboard")).await);
    let tasks = body(&peer.tool("boards_create", board("taskboard")).await);
    let address = |made: &Value| made["value"]["address"].as_str().unwrap().to_owned();
    (address(&ideas), address(&tasks))
}

#[tokio::test]
async fn an_agent_gives_a_task_to_another_agent_and_lists_by_assignee() {
    let core = core();
    let agent = core
        .lock()
        .unwrap()
        .create_agent(
            &Ctx::person(),
            morgan_protocol::AgentInit {
                name: "Billing".into(),
                mailbox: "billing-api".into(),
                ..Default::default()
            },
        )
        .unwrap()
        .value;
    let mut peer = connect(core.clone(), Some("Claude Code")).await;
    let (_, tasks) = boards(&mut peer).await;
    let on_tasks = token(&mut peer, &tasks).await;
    let new = body(
        &peer
            .tool(
                "task_create",
                json!({"token": on_tasks, "board": tasks, "title": "Newsletter", "status": "todo", "priority": "urgent"}),
            )
            .await,
    );
    assert_eq!(new["value"]["key"], "SUM-1");
    assert_eq!(new["value"]["priority"], "urgent");
    let new_uri = new["value"]["address"].as_str().unwrap();
    let given = peer
        .tool(
            "task_update",
            json!({"token": on_tasks, "task": new_uri, "priority": "low", "assignee": "#billing-api"}),
        )
        .await;
    assert_eq!(given["isError"], false, "{}", said(&given));
    let given = body(&given)["value"].clone();
    assert_eq!(given["priority"], "low");
    assert_eq!(given["assignee"], json!({"kind": "agent", "id": agent.id}));
    assert_eq!(given["run"], "queued");
    let bad = peer
        .tool(
            "task_update",
            json!({"token": on_tasks, "task": new_uri, "priority": "important"}),
        )
        .await;
    assert!(said(&bad).contains("priority"));

    let listed = body(
        &peer
            .tool("task_list", json!({"assignee": "billing-api"}))
            .await,
    );
    assert_eq!(listed["tasks"][0]["key"], "SUM-1");
    let none = body(&peer.tool("task_list", json!({"assignee": "none"})).await);
    assert_eq!(none["tasks"], json!([]));
    let unknown = peer
        .tool("task_list", json!({"assignee": "nobody-here"}))
        .await;
    assert_eq!(unknown["isError"], true);
}

#[tokio::test]
async fn an_agent_reads_a_diagram_and_applies_a_batch_in_one_change() {
    let core = core();
    let diagram = {
        let mut core = core.lock().unwrap();
        let board = core
            .create_board(
                &Ctx::person(),
                "Fluxo de devoluções e trocas",
                Layout::Whiteboard,
            )
            .unwrap()
            .value
            .id;
        core.create_diagram(
            &Ctx::person(),
            morgan_core::NewDiagram {
                board,
                title: "Arquitetura de devoluções".into(),
                purpose: "Como um pedido de devolução vira reembolso".into(),
                template: "arquitetura".into(),
                x: 320.0,
                y: 110.0,
            },
        )
        .unwrap()
        .value
        .id
    };
    let mut peer = connect(core.clone(), Some("Claude Code")).await;
    let read = body(&peer.tool("diagram_read", json!({"id": diagram})).await);
    assert_eq!(read["formato"], 1);
    assert!(read["membros"].as_array().unwrap().is_empty());
    let revision = read["revisao"].clone();
    let applied = peer
        .tool(
            "diagram_apply",
            json!({
                "id": diagram,
                "revisao": revision,
                "lote": [
                    {"op": "member_add", "tipo": "t1", "texto": "Cliente", "ref": "cli"},
                    {"op": "member_add", "tipo": "t2", "texto": "API de devoluções", "ref": "api"},
                    {"op": "edge_add", "origem": "cli", "destino": "api", "tipo": "c1"}
                ]
            }),
        )
        .await;
    assert_eq!(applied["isError"], false);
    assert_eq!(body(&applied)["created"].as_array().unwrap().len(), 3);

    let stale = peer
        .tool(
            "diagram_apply",
            json!({
                "id": diagram,
                "revisao": revision,
                "lote": [{"op": "member_add", "tipo": "t1", "texto": "Atrasado"}]
            }),
        )
        .await;
    assert_eq!(stale["isError"], true);
    assert!(
        said(&stale).contains("REVISAO_DESATUALIZADA"),
        "{}",
        said(&stale)
    );
    let after = body(&peer.tool("diagram_read", json!({"id": diagram})).await);
    assert_eq!(after["membros"].as_array().unwrap().len(), 2);
    assert_eq!(after["conexoes"].as_array().unwrap().len(), 1);
}

/// A board with an architecture diagram on it: the ids of both.
fn board_with_diagram(core: &SharedCore) -> (String, String) {
    let mut core = core.lock().unwrap();
    let board = core
        .create_board(
            &Ctx::person(),
            "Fluxo de devoluções e trocas",
            Layout::Whiteboard,
        )
        .unwrap()
        .value
        .id;
    let diagram = core
        .create_diagram(
            &Ctx::person(),
            morgan_core::NewDiagram {
                board: board.clone(),
                title: "Arquitetura de devoluções".into(),
                purpose: "Como um pedido de devolução vira reembolso".into(),
                template: "arquitetura".into(),
                x: 320.0,
                y: 110.0,
            },
        )
        .unwrap()
        .value
        .id;
    (board, diagram)
}

#[tokio::test]
async fn note_update_keeps_a_members_diagram_and_type_and_still_moves_the_revision() {
    let core = core();
    let (board, diagram) = board_with_diagram(&core);
    let mut peer = connect(core.clone(), Some("Claude Code")).await;
    let write = token(&mut peer, &board).await;
    let read = body(&peer.tool("diagram_read", json!({"id": diagram})).await);
    let applied = body(
        &peer
            .tool(
                "diagram_apply",
                json!({
                    "id": diagram,
                    "revisao": read["revisao"],
                    "lote": [{"op": "member_add", "tipo": "t1", "texto": "Cliente"}]
                }),
            )
            .await,
    );
    let note = applied["created"][0]["address"]
        .as_str()
        .unwrap()
        .to_owned();
    let before = body(&peer.tool("diagram_read", json!({"id": diagram})).await);
    let member = before["membros"][0].clone();

    // The text may change. Membership and type are not arguments of note_update: passed anyway, they do nothing.
    let edited = peer
        .tool(
            "note_update",
            json!({
                "token": write,
                "note": note,
                "text": "Cliente que devolve",
                "tipo": "t2",
                "diagram": null
            }),
        )
        .await;
    assert_eq!(edited["isError"], false, "{}", said(&edited));

    let after = body(&peer.tool("diagram_read", json!({"id": diagram})).await);
    assert_eq!(after["membros"].as_array().unwrap().len(), 1);
    assert_eq!(after["membros"][0]["id"], member["id"]);
    assert_eq!(after["membros"][0]["tipo"], member["tipo"]);
    assert_eq!(after["membros"][0]["texto"], "Cliente que devolve");
    assert!(after["revisao"].as_i64().unwrap() > before["revisao"].as_i64().unwrap());

    // A batch read before the edit is refused, and the refusal names the member the edit changed.
    let stale = peer
        .tool(
            "diagram_apply",
            json!({
                "id": diagram,
                "revisao": before["revisao"],
                "lote": [{"op": "member_add", "tipo": "t1", "texto": "Atrasado"}]
            }),
        )
        .await;
    assert_eq!(stale["isError"], true);
    assert!(
        said(&stale).contains("REVISAO_DESATUALIZADA"),
        "{}",
        said(&stale)
    );
    let changed = format!("\"{}\"", member["id"].as_str().unwrap());
    assert!(said(&stale).contains(&changed), "{}", said(&stale));
}

#[tokio::test]
async fn agents_add_addenda_and_remove_only_their_own() {
    let core = core();
    let mut claude = connect_as(core.clone(), Some("Claude Code"), "conn-1").await;
    let mut gemini = connect_as(core.clone(), Some("Gemini"), "conn-2").await;
    let board = body(
        &claude
            .tool("boards_create", json!({"title": "Verão"}))
            .await,
    );
    let board = board["value"]["address"].as_str().unwrap().to_owned();
    let on_board = token(&mut claude, &board).await;
    let created = note(
        &mut claude,
        json!({"token": on_board, "board": board, "text": "Política de devoluções"}),
    )
    .await;
    let uri = created["value"]["address"].as_str().unwrap().to_owned();

    // Gemini adds while Claude's token holds the note.
    let gemini_token = token(&mut gemini, &board).await;
    let theirs = gemini
        .tool(
            "note_add_addendum",
            json!({"token": gemini_token, "note": uri, "text": "PR https://example.com/pr/1"}),
        )
        .await;
    assert_eq!(theirs["isError"], false, "{}", said(&theirs));
    let theirs = body(&theirs)["value"]["address"]
        .as_str()
        .unwrap()
        .to_owned();
    assert!(theirs.starts_with("morgan://addendum/"));
    let own = body(
        &claude
            .tool(
                "note_add_addendum",
                json!({"token": on_board, "note": uri, "text": "branch feat/trocas"}),
            )
            .await,
    );
    let own = own["value"]["address"].as_str().unwrap().to_owned();

    let read = body(&claude.tool("read", json!({"uri": uri})).await);
    assert_eq!(read["text"], "Política de devoluções");
    assert_eq!(read["addenda"][0]["author"]["name"], "Gemini");
    assert_eq!(read["addenda"][1]["text"], "branch feat/trocas");

    let refused = claude
        .tool(
            "note_remove_addendum",
            json!({"token": on_board, "addendum": theirs}),
        )
        .await;
    assert_eq!(refused["isError"], true);
    assert!(
        said(&refused).starts_with("not_author"),
        "{}",
        said(&refused)
    );
    let removed = claude
        .tool(
            "note_remove_addendum",
            json!({"token": on_board, "addendum": own}),
        )
        .await;
    assert_eq!(removed["isError"], false, "{}", said(&removed));
    let archived = claude
        .tool("archive", json!({"token": on_board, "uri": theirs}))
        .await;
    assert_eq!(archived["isError"], true);
    assert!(said(&archived).contains("note_remove_addendum"));
    let read = body(&claude.tool("read", json!({"uri": uri})).await);
    assert_eq!(read["addenda"].as_array().unwrap().len(), 1);
    let wrong = claude
        .tool(
            "note_remove_addendum",
            json!({"token": on_board, "addendum": uri}),
        )
        .await;
    assert_eq!(wrong["isError"], true);
}

#[tokio::test]
async fn an_agent_writes_to_a_mailbox_and_reads_the_thread() {
    let core = core();
    core.lock()
        .unwrap()
        .create_agent(
            &Ctx::person(),
            morgan_protocol::AgentInit {
                name: "Agent A".into(),
                mailbox: "billing-api".into(),
                instructions: Some("secret instructions".into()),
                ..Default::default()
            },
        )
        .unwrap();
    let mut peer = connect(core.clone(), Some("Claude Code")).await;
    let sent = peer
        .tool(
            "mailbox_send",
            json!({"mailbox": "#billing-api", "subject": "Deploy", "body": "Is the refund fix out?"}),
        )
        .await;
    assert_eq!(sent["isError"], false);
    assert_eq!(body(&sent)["mailbox"], "#billing-api");
    assert_eq!(body(&sent)["created"], true);
    let thread = body(&sent)["thread"]
        .as_str()
        .unwrap()
        .trim_start_matches("morgan://thread/")
        .to_owned();
    let again = peer
        .tool(
            "mailbox_send",
            json!({"mailbox": "billing-api", "thread": format!("morgan://thread/{thread}"), "body": "And the invoice?"}),
        )
        .await;
    assert_eq!(body(&again)["created"], false);
    let listed = body(&peer.tool("mailboxes_list", json!({})).await);
    assert_eq!(listed["mailboxes"][0]["mailbox"], "#billing-api");
    assert!(!listed.to_string().contains("secret instructions"));
    let first_thread = listed["threads"]
        .as_array()
        .unwrap()
        .iter()
        .find(|summary| summary["thread"]["id"] == thread.as_str())
        .unwrap();
    assert_eq!(first_thread["count"], 2);
    let read = peer
        .tool("read", json!({"uri": format!("morgan://thread/{thread}")}))
        .await;
    assert_eq!(body(&read)["messages"][1]["body"], "And the invoice?");
    let missing = peer
        .tool(
            "mailbox_send",
            json!({"mailbox": "#nope", "subject": "x", "body": "y"}),
        )
        .await;
    assert_eq!(missing["isError"], true);
    assert_eq!(missing["structuredContent"]["error"], "not_found");
}

#[tokio::test]
async fn agents_comment_on_tasks_and_change_only_their_own_comments() {
    let core = core();
    let mut claude = connect(core.clone(), Some("Claude Code")).await;
    let mut gemini = connect_as(core.clone(), Some("Gemini"), "conn-gemini").await;
    let (_, tasks) = boards(&mut claude).await;
    let on_tasks = token(&mut claude, &tasks).await;
    let made = body(
        &claude
            .tool(
                "task_create",
                json!({"token": on_tasks, "board": tasks, "title": "Checkout"}),
            )
            .await,
    );
    let task = made["value"]["address"].as_str().unwrap().to_owned();
    let said_it = body(
        &claude
            .tool(
                "task_comment",
                json!({"token": on_tasks, "task": task, "body": "Found the **bug**"}),
            )
            .await,
    );
    let comment = said_it["value"]["address"].as_str().unwrap().to_owned();
    assert_eq!(said_it["value"]["author"]["name"], "Claude Code");
    let edited = body(
        &claude
            .tool(
                "task_comment_update",
                json!({"token": on_tasks, "comment": comment, "body": "Fixed it"}),
            )
            .await,
    );
    assert!(edited["value"]["editedAt"].is_number());
    let read = body(&claude.tool("read", json!({"uri": task})).await);
    assert_eq!(read["comments"][0]["body"], "Fixed it");
    claude
        .tool("token_release", json!({"token": on_tasks}))
        .await;

    let on_gemini = token(&mut gemini, &tasks).await;
    let theirs = json!({"token": on_gemini, "comment": comment});
    let refused = gemini.tool("task_comment_remove", theirs.clone()).await;
    assert_eq!(refused["isError"], true);
    assert!(said(&refused).contains("not_author"), "{}", said(&refused));
    let rewrite = json!({"token": on_gemini, "comment": comment, "body": "mine now"});
    assert_eq!(
        gemini.tool("task_comment_update", rewrite).await["isError"],
        true
    );
    let archived = gemini
        .tool("archive", json!({"token": on_gemini, "uri": comment}))
        .await;
    assert!(said(&archived).contains("task_comment_remove"));
}

#[tokio::test]
async fn a_program_sends_by_key_once_and_lists_what_needs_the_person() {
    let core = core();
    core.lock()
        .unwrap()
        .create_agent(
            &Ctx::person(),
            morgan_protocol::AgentInit {
                name: "Triage agent".into(),
                mailbox: "billing-api".into(),
                ..Default::default()
            },
        )
        .unwrap();
    let mut peer = connect(core.clone(), Some("support-factory")).await;
    let plain = json!({"mailbox": "billing-api", "subject": "Deploy", "body": "Is it out?"});
    peer.tool("mailbox_send", plain).await;
    let keyed = json!({"mailbox": "billing-api", "key": "ci:run-7", "once": "run-7", "subject": "CI", "body": "Red"});
    let first = body(&peer.tool("mailbox_send", keyed.clone()).await);
    let repeat = body(&peer.tool("mailbox_send", keyed).await);
    assert_eq!(
        (first["duplicate"].clone(), repeat["duplicate"].clone()),
        (json!(false), json!(true))
    );
    let by_key = body(
        &peer
            .tool(
                "mailbox_threads",
                json!({"mailbox": "#billing-api", "key": "ci:run-7"}),
            )
            .await,
    );
    assert_eq!(by_key[0]["thread"]["key"], "ci:run-7");
    let waiting = body(
        &peer
            .tool(
                "mailbox_threads",
                json!({"mailbox": "billing-api", "needs_you": true}),
            )
            .await,
    );
    assert_eq!(waiting.as_array().unwrap().len(), 2);
}

/// `#sup-triage` with the thread of SUP-123, the triage agent and the runner connected.
async fn factory() -> (SharedCore, Peer, Peer, Value) {
    let core = core();
    core.lock()
        .unwrap()
        .create_agent(
            &Ctx::person(),
            morgan_protocol::AgentInit {
                name: "Triage agent".into(),
                mailbox: "sup-triage".into(),
                ..Default::default()
            },
        )
        .unwrap();
    let agent = connect(core.clone(), Some("Triage agent")).await;
    let runner = connect_as(core.clone(), Some("support-factory"), "conn-runner").await;
    let ticket = json!({"mailbox": "sup-triage", "key": "jira:SUP-123", "subject": "SUP-123", "body": "Pagou duas vezes."});
    let mut runner = runner;
    let thread = body(&runner.tool("mailbox_send", ticket).await)["thread"].clone();
    (core, agent, runner, thread)
}

#[tokio::test]
async fn an_agent_parks_a_write_and_a_runner_executes_what_the_person_approved() {
    let (core, mut agent, mut runner, thread) = factory().await;
    let parked = body(
        &agent
            .tool(
                "request_park",
                json!({"thread": thread, "kind": "jira.comment", "target": "jira:SUP-123",
                       "payload": {"body": "Pode enviar o segundo boleto?"}, "ttl_seconds": 3600}),
            )
            .await,
    );
    assert_eq!(parked["state"], "parked");
    let address = parked["address"].as_str().unwrap().to_owned();
    let early = runner
        .tool(
            "request_claim",
            json!({"request": address, "runner": "factory"}),
        )
        .await;
    assert_eq!(
        early["isError"], true,
        "nothing runs before the person approves"
    );
    let hash = parked["hash"].as_str().unwrap().to_owned();
    core.lock()
        .unwrap()
        .decide_request(
            &Ctx::person(),
            &address,
            morgan_core::Decision {
                approve: true,
                hash: hash.clone(),
                note: None,
            },
        )
        .unwrap();
    let approved = body(
        &runner
            .tool(
                "request_list",
                json!({"state": "approved", "kind": "jira.*"}),
            )
            .await,
    );
    assert_eq!(approved[0]["address"], address.as_str());
    let claimed = body(
        &runner
            .tool(
                "request_claim",
                json!({"request": address, "runner": "factory", "lease_seconds": 300}),
            )
            .await,
    );
    assert_eq!(claimed["payload"]["body"], "Pode enviar o segundo boleto?");
    let done = body(
        &runner
            .tool(
                "request_done",
                json!({"request": address, "runner": "factory", "result": "comment 10023"}),
            )
            .await,
    );
    assert_eq!(done["state"], "executed");
    let read = body(&agent.tool("read", json!({"uri": address})).await);
    assert_eq!(read["state"], "executed");
    let unknown = runner.tool("request_list", json!({"state": "maybe"})).await;
    assert_eq!(unknown["isError"], true);
    let failed = runner
        .tool(
            "request_fail",
            json!({"request": address, "runner": "factory", "error": "late"}),
        )
        .await;
    assert_eq!(failed["isError"], true);
}
