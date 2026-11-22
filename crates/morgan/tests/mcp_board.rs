use std::{
    io::{BufRead, BufReader, Write},
    path::Path,
    process::{Child, ChildStdin, Command, Stdio},
    sync::mpsc::{self, Receiver},
    thread,
    time::{Duration, Instant},
};

use automerge::{AutoCommit, ROOT, ReadDoc, transaction::Transactable};
use morgan_core::{DATA_DIR_ENV, Store, board::Board, settings::CONFIG_ENV};
use serde_json::{Value, json};

/// The real headless app process, with a response deadline and cleanup on failure.
struct Mcp {
    child: Child,
    input: Option<ChildStdin>,
    output: Receiver<Value>,
    next_id: u32,
}

impl Mcp {
    fn spawn(dir: &Path) -> Self {
        let mut child = Command::new(env!("CARGO_BIN_EXE_morgan"))
            .arg("mcp")
            .env(DATA_DIR_ENV, dir)
            // Never read or write the developer's real ~/.config/morgan.
            .env(CONFIG_ENV, dir.join("config.toml"))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let input = child.stdin.take().unwrap();
        let stdout = child.stdout.take().unwrap();
        let (sender, output) = mpsc::channel();
        thread::spawn(move || {
            for line in BufReader::new(stdout).lines() {
                let value = serde_json::from_str(&line.unwrap()).unwrap();
                if sender.send(value).is_err() {
                    return;
                }
            }
        });

        let mut client = Self {
            child,
            input: Some(input),
            output,
            next_id: 1,
        };
        client.request(
            "initialize",
            json!({
                "protocolVersion": "2025-11-25",
                "clientInfo": {"name": "morgan-board-test", "version": "1"},
                "capabilities": {},
            }),
        );
        writeln!(
            client.input.as_mut().unwrap(),
            "{}",
            json!({"jsonrpc":"2.0","method":"notifications/initialized"})
        )
        .unwrap();
        client
    }

    fn send(&mut self, method: &str, params: Value) {
        writeln!(
            self.input.as_mut().unwrap(),
            "{}",
            json!({
                "jsonrpc":"2.0","id":self.next_id,"method":method,"params":params,
            })
        )
        .unwrap();
    }

    fn receive(&mut self) -> Value {
        let response = self.receive_raw();
        assert!(response.get("error").is_none(), "{response}");
        assert_ne!(response["result"]["isError"], true, "{response}");
        response["result"].clone()
    }

    fn receive_raw(&mut self) -> Value {
        let response = self.output.recv_timeout(Duration::from_secs(10)).unwrap();
        assert_eq!(response["id"], self.next_id, "{response}");
        self.next_id += 1;
        response
    }

    /// Calls a tool that must fail and returns the JSON-RPC error message.
    fn tool_refused(&mut self, name: &str, arguments: Value) -> String {
        self.send("tools/call", json!({"name":name,"arguments":arguments}));
        let response = self.receive_raw();
        response["error"]["message"]
            .as_str()
            .unwrap_or_else(|| panic!("expected an error: {response}"))
            .to_owned()
    }

    fn request(&mut self, method: &str, params: Value) -> Value {
        self.send(method, params);
        self.receive()
    }

    fn tool(&mut self, name: &str, arguments: Value) -> Value {
        self.request("tools/call", json!({"name":name,"arguments":arguments}))["structuredContent"]
            .clone()
    }
}

impl Drop for Mcp {
    fn drop(&mut self) {
        // Closing stdin ends the server normally, so an instrumented build can write its
        // coverage profile; kill only if it does not exit in time.
        drop(self.input.take());
        let deadline = Instant::now() + Duration::from_secs(5);
        while Instant::now() < deadline {
            if matches!(self.child.try_wait(), Ok(Some(_))) {
                return;
            }
            thread::sleep(Duration::from_millis(20));
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn assert_positions(board: &Board, local_id: &str, remote_id: &str) {
    let nodes = board.nodes();
    assert_eq!(
        nodes.iter().find(|node| node.id == local_id).unwrap().x,
        725.0
    );
    let remote = nodes.iter().find(|node| node.id == remote_id).unwrap();
    assert_eq!((remote.x, remote.y), (450.0, 90.0));
}

#[test]
fn stdio_tools_work_without_the_app_and_merge_with_a_concurrent_ui_edit() {
    let dir = tempfile::tempdir().unwrap();
    let mut mcp = Mcp::spawn(dir.path());

    // The first read also seeds the store. No app process or UI connection exists yet.
    let initial = mcp.tool("board.read", json!({}));
    let board_id = initial["board_id"].as_str().unwrap();
    let local_id = initial["nodes"][0]["id"].as_str().unwrap();
    let remote_id = initial["nodes"][1]["id"].as_str().unwrap();

    let mut store = Store::open(&dir.path().join("morgan.sqlite3")).unwrap();
    let cursor = store.latest_change_seq().unwrap();
    let mut opened = store.open_default_board().unwrap();
    let mut ui = AutoCommit::load(&opened.board.tracked_mut().save_full()).unwrap();
    let before = ui.get_heads();

    // Edit on the UI actor while the stdio peer writes. The UI save is made
    // after the tool replies, so neither edit is based on the other's heads.
    mcp.send(
        "tools/call",
        json!({
            "name": "node.move",
            "arguments": {"board_id":board_id,"node_id":remote_id,"x":450,"y":90},
        }),
    );
    let nodes = ui.get(ROOT, "nodes").unwrap().unwrap().1;
    let local_node = ui.get(&nodes, local_id).unwrap().unwrap().1;
    ui.put(&local_node, "x", 725.0).unwrap();
    assert_eq!(mcp.receive()["structuredContent"]["node_id"], remote_id);
    store
        .apply_changes(
            &mut opened,
            &[(board_id.to_owned(), ui.save_after(&before))],
        )
        .unwrap();

    let created_doc = mcp.tool(
        "node.create",
        json!({"kind":"doc","x":5,"y":10,"text":"Gift wrap options"}),
    );
    let created_postit = mcp.tool(
        "postit.create",
        json!({"x":10,"y":10,"text":"Hello\nfrom MCP"}),
    );
    let new_doc_id = created_doc["node_id"].as_str().unwrap();
    let new_postit_id = created_postit["node_id"].as_str().unwrap();
    let edge = mcp.tool(
        "connection.create",
        json!({"from_node":new_doc_id,"to_node":new_postit_id,"label":"notes"}),
    );

    let delta = store.poll_board_changes(&mut opened, cursor).unwrap();
    assert!(delta.cursor > cursor);
    assert_positions(&opened.board, local_id, remote_id);
    let board_row = delta.docs.last().unwrap();
    assert_eq!(board_row.0, board_id);
    ui.load_incremental(&board_row.1).unwrap();

    // The reopened database and the UI replica agree on the full board state.
    let mut reopened = Store::open(store.path())
        .unwrap()
        .open_board(board_id)
        .unwrap();
    assert_positions(&reopened.board, local_id, remote_id);
    let mut persisted = AutoCommit::load(&reopened.board.tracked_mut().save_full()).unwrap();
    assert_eq!(ui.get_heads(), persisted.get_heads());

    let doc_id = created_doc["content_id"].as_str().unwrap();
    let postit_id = created_postit["content_id"].as_str().unwrap();
    assert_eq!(delta.docs.len(), 3);
    assert_eq!(opened.contents[doc_id].text(), "Gift wrap options");
    assert_eq!(opened.contents[postit_id].text(), "Hello\nfrom MCP");
    let connection_id = edge["connection_id"].as_str().unwrap();
    let connection = opened
        .board
        .connections()
        .into_iter()
        .find(|connection| connection.id == connection_id)
        .unwrap();
    assert_eq!(connection.label.as_deref(), Some("notes"));
    assert!(
        store
            .poll_board_changes(&mut opened, delta.cursor)
            .unwrap()
            .docs
            .is_empty()
    );
}

#[test]
fn postit_promote_is_available_through_mcp_and_keeps_the_content_id() {
    let dir = tempfile::tempdir().unwrap();
    let mut mcp = Mcp::spawn(dir.path());
    let board = mcp.tool("board.read", json!({}));
    let board_id = board["board_id"].as_str().unwrap();
    let created = mcp.tool(
        "postit.create",
        json!({"board_id":board_id,"x":20,"y":30,"text":"Title\nBody"}),
    );
    let node_id = created["node_id"].as_str().unwrap();
    let content_id = created["content_id"].as_str().unwrap();
    let promoted = mcp.tool(
        "postit.promote",
        json!({"board_id":board_id,"node_id":node_id}),
    );
    assert_eq!(promoted["content_id"], content_id);
    let reread = mcp.tool("board.read", json!({"board_id":board_id}));
    let node = reread["nodes"]
        .as_array()
        .unwrap()
        .iter()
        .find(|node| node["id"] == node_id)
        .unwrap();
    assert_eq!(node["kind"], "doc");
    assert_eq!(node["content_id"], content_id);
}

#[test]
fn doc_patch_from_older_heads_keeps_the_ui_edit_and_moves_the_requested_block() {
    let dir = tempfile::tempdir().unwrap();
    let mut mcp = Mcp::spawn(dir.path());
    let created = mcp.tool("node.create", json!({"kind":"doc","x":0,"y":0}));
    let id = created["content_id"].as_str().unwrap();
    let initial = mcp.tool("doc.read", json!({"doc_id":id}));
    let base = mcp.tool(
        "doc.patch",
        json!({"doc_id":id,"base_heads":initial["heads"],"author":"Jun","ops":[
            {"op":"insert","block_type":"decision","text":"third"},
            {"op":"insert","block_type":"callout","text":"second"},
            {"op":"insert","block_type":"paragraph","text":"first"}
        ]}),
    );
    let first = base["blocks"][0]["id"].as_str().unwrap();
    let second = base["blocks"][1]["id"].as_str().unwrap();
    let third = base["blocks"][2]["id"].as_str().unwrap();
    let mut store = Store::open(&dir.path().join("morgan.sqlite3")).unwrap();
    let mut opened = store.open_default_board().unwrap();
    let mut ui = AutoCommit::load(
        &opened
            .contents
            .get_mut(id)
            .unwrap()
            .tracked_mut()
            .save_full(),
    )
    .unwrap();
    let before = ui.get_heads();
    let blocks = ui.get(ROOT, "blocks").unwrap().unwrap().1;
    let block = ui.get(&blocks, first).unwrap().unwrap().1;
    let text = ui.get(&block, "text").unwrap().unwrap().1;
    ui.splice_text(&text, 5, 0, " from UI").unwrap();
    store
        .apply_changes(&mut opened, &[(id.to_owned(), ui.save_after(&before))])
        .unwrap();

    let patched = mcp.tool(
        "doc.patch",
        json!({"doc_id":id,"base_heads":base["heads"],"ops":[
            {"op":"replace_text","block_id":second,"start":0,"end":6,"text":"MCP"},
            {"op":"move","block_id":third,"after":null}
        ]}),
    );
    assert_eq!(patched["blocks"][0]["id"], third);
    assert_eq!(patched["blocks"][0]["attrs"]["status"], "proposed");
    assert_eq!(patched["blocks"][0]["attrs"]["author"], "Jun");
    assert_eq!(patched["blocks"][1]["text"], "first from UI");
    assert_eq!(patched["blocks"][2]["text"], "MCP");
    assert_eq!(mcp.tool("doc.read", json!({"doc_id":id})), patched);
}

#[test]
fn agents_can_format_comment_on_and_report_presence_in_a_document() {
    let dir = tempfile::tempdir().unwrap();
    let mut mcp = Mcp::spawn(dir.path());
    let created = mcp.tool("node.create", json!({"kind":"doc","x":0,"y":0}));
    let id = created["content_id"].as_str().unwrap();
    let initial = mcp.tool("doc.read", json!({"doc_id":id}));
    let body = mcp.tool(
        "doc.patch",
        json!({"doc_id":id,"base_heads":initial["heads"],"ops":[
            {"op":"insert","block_type":"paragraph","text":"A🦀 mark"}
        ]}),
    );
    let block = body["blocks"][0]["id"].as_str().unwrap();
    let formatted = mcp.tool(
        "doc.patch",
        json!({"doc_id":id,"base_heads":body["heads"],"ops":[
            {"op":"set_mark","block_id":block,"mark":"bold","start":1,"end":2}
        ]}),
    );
    assert_eq!(
        formatted["blocks"][0]["marks"],
        json!([{"name":"bold","value":true,"start":1,"end":2}])
    );

    let thread = mcp.tool(
        "doc.comment",
        json!({"anchor":{"document":id,"block":block,"quote":"🦀"},"body":"Maya: is the crab on brand?"}),
    );
    let thread_id = thread["thread_id"].as_str().unwrap();
    mcp.tool(
        "doc.reply",
        json!({"doc_id":id,"thread_id":thread_id,"body":"Jun: yes, keep it"}),
    );
    mcp.tool(
        "doc.resolve",
        json!({"doc_id":id,"thread_id":thread_id,"resolved":true}),
    );
    let read = mcp.tool("doc.read", json!({"doc_id":id}));
    assert_eq!(read["threads"][0]["resolved"], true);
    assert_eq!(
        read["threads"][0]["messages"][1]["body"],
        "Jun: yes, keep it"
    );
    assert_eq!(read["threads"][0]["excerpt"], "🦀");

    let presence = mcp.tool("doc.set_presence", json!({
        "doc_id":id,"session_id":"agent-session","writer_name":"Jun","block_id":block,"anchor":1,"head":2
    }));
    assert_eq!(presence["cursors"][0]["writer_name"], "Jun");
    assert_eq!(mcp.tool("doc.presence", json!({"doc_id":id})), presence);
    assert_eq!(
        mcp.tool("doc.read", json!({"doc_id":id}))["heads"],
        read["heads"]
    );
}

#[test]
#[expect(
    clippy::cognitive_complexity,
    reason = "legacy: over the complexity limit; shrink it, never grow it"
)]
fn agents_read_and_update_the_same_settings_file_people_edit() {
    let dir = tempfile::tempdir().unwrap();
    let config = dir.path().join("config.toml");
    let mut mcp = Mcp::spawn(dir.path());

    let defaults = mcp.tool("settings.read", json!({}));
    assert_eq!(defaults["path"], config.display().to_string());
    assert_eq!(defaults["canvas_grid"], true);
    assert_eq!(defaults["error"], Value::Null);
    assert_eq!(defaults["storage"]["source"], "env");
    assert_eq!(defaults["storage"]["restart_required"], false);
    assert!(!config.exists());

    std::fs::write(&config, "# mine\n[canvas]\ngrid = true\n").unwrap();
    let updated = mcp.tool(
        "settings.update",
        json!({"canvas_grid": false, "data_dir": "~/elsewhere"}),
    );
    assert_eq!(updated["canvas_grid"], false);
    assert_eq!(updated["data_dir"], "~/elsewhere");
    let text = std::fs::read_to_string(&config).unwrap();
    assert!(text.starts_with("data_dir = \"~/elsewhere\""), "{text}");
    assert!(text.contains("# mine\n[canvas]\ngrid = false\n"), "{text}");

    let cleared = mcp.tool("settings.update", json!({"data_dir": ""}));
    assert_eq!(cleared["data_dir"], Value::Null);

    let refused = mcp.tool_refused("settings.update", json!({"data_dir": "relative"}));
    assert!(refused.contains("data_dir"), "{refused}");

    std::fs::write(&config, "[canvas\n").unwrap();
    let broken = mcp.tool("settings.read", json!({}));
    assert!(broken["error"].is_string(), "{broken}");
    let refused = mcp.tool_refused("settings.update", json!({"canvas_grid": true}));
    assert!(refused.contains("fix it by hand"), "{refused}");
    assert_eq!(std::fs::read_to_string(&config).unwrap(), "[canvas\n");
}

#[test]
#[expect(
    clippy::cognitive_complexity,
    reason = "legacy: over the complexity limit; shrink it, never grow it"
)]
fn agents_duplicate_a_board_and_keep_the_original() {
    let dir = tempfile::tempdir().unwrap();
    let mut mcp = Mcp::spawn(dir.path());
    let original = mcp.tool("board.read", json!({}));
    let original_id = original["board_id"].as_str().unwrap().to_owned();
    mcp.tool(
        "boards.pin",
        json!({"board_id": original_id, "pinned": true}),
    );

    let copy = mcp.tool("boards.duplicate", json!({"board_id": original_id}));
    let copy_id = copy["board_id"].as_str().unwrap().to_owned();
    assert_ne!(copy_id, original_id);
    assert_eq!(copy["title"], "My board copy");
    assert_eq!(copy["node_count"], 2);
    assert_eq!(copy["pinned"], false);
    assert!(copy["archived_at"].is_null());

    let copied = mcp.tool("board.read", json!({"board_id": copy_id}));
    let copied_nodes = copied["nodes"].as_array().unwrap();
    let original_nodes = original["nodes"].as_array().unwrap();
    assert_eq!(copied_nodes.len(), original_nodes.len());
    for (old, new) in original_nodes.iter().zip(copied_nodes) {
        assert_ne!(new["id"], old["id"]);
        // Documents are shared; a note lives on one board, so the copy has its own.
        if old["kind"] == "doc" {
            assert_eq!(new["content_id"], old["content_id"]);
        } else {
            assert_ne!(new["content_id"], old["content_id"]);
        }
        assert_eq!(new["x"], old["x"]);
        assert_eq!(new["y"], old["y"]);
    }

    let unchanged = mcp.tool("board.read", json!({"board_id": original_id}));
    assert_eq!(unchanged["title"], "My board");
    assert_eq!(unchanged["nodes"], original["nodes"]);
    let listed = mcp.tool("boards.list", json!({}));
    assert_eq!(listed["boards"].as_array().unwrap().len(), 2);

    let missing = mcp.tool_refused("boards.duplicate", json!({"board_id": "not-a-board"}));
    assert!(missing.contains("not-a-board"), "{missing}");
}

#[test]
#[expect(
    clippy::cognitive_complexity,
    reason = "legacy: over the complexity limit; shrink it, never grow it"
)]
fn agents_list_create_rename_pin_and_archive_boards() {
    let dir = tempfile::tempdir().unwrap();
    let mut mcp = Mcp::spawn(dir.path());
    // The first read seeds the launch board.
    let launch_id = mcp.tool("board.read", json!({}))["board_id"]
        .as_str()
        .unwrap()
        .to_owned();

    let listed = mcp.tool("boards.list", json!({}));
    let launch = &listed["boards"][0];
    assert_eq!(listed["boards"].as_array().unwrap().len(), 1);
    assert_eq!(launch["board_id"], launch_id.as_str());
    assert_eq!(launch["node_count"], 2);
    assert_eq!(launch["pinned"], false);
    assert!(launch["archived_at"].is_null());
    assert!(launch["updated_at"].as_i64().unwrap() > 0);

    let created = mcp.tool("boards.create", json!({"title": "  Summer sale launch "}));
    let id = created["board_id"].as_str().unwrap().to_owned();
    assert_eq!(created["title"], "Summer sale launch");
    assert_eq!(created["node_count"], 0);
    let untitled = mcp.tool("boards.create", json!({}));
    assert_eq!(untitled["title"], "Untitled board");

    let renamed = mcp.tool(
        "boards.rename",
        json!({"board_id": id, "title": "Peak season retro"}),
    );
    assert_eq!(renamed["title"], "Peak season retro");
    let pinned = mcp.tool("boards.pin", json!({"board_id": id, "pinned": true}));
    assert_eq!(pinned["pinned"], true);
    let archived = mcp.tool("boards.archive", json!({"board_id": id}));
    assert!(archived["archived_at"].as_i64().unwrap() > 0);
    let restored = mcp.tool("boards.unarchive", json!({"board_id": id}));
    assert!(restored["archived_at"].is_null());
    assert_eq!(restored["pinned"], true);

    // Board tools take an explicit board_id; omitting it keeps the board the person last opened.
    let read = mcp.tool("board.read", json!({"board_id": id}));
    assert_eq!(read["board_id"], id.as_str());
    assert_eq!(read["title"], "Peak season retro");
    assert_eq!(
        mcp.tool("board.read", json!({}))["board_id"],
        launch_id.as_str()
    );

    let blank = mcp.tool_refused("boards.rename", json!({"board_id": id, "title": "  "}));
    assert!(blank.contains("a board needs a title"), "{blank}");
    let missing = mcp.tool_refused(
        "boards.pin",
        json!({"board_id": "not-a-board", "pinned": true}),
    );
    assert!(missing.contains("not-a-board"), "{missing}");
}
