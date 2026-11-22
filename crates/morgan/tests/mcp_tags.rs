use std::{
    io::{BufRead, BufReader, Write},
    path::Path,
    process::{Child, ChildStdin, Command, Stdio},
    sync::mpsc::{self, Receiver},
    thread,
    time::{Duration, Instant},
};

use morgan_core::{DATA_DIR_ENV, settings::CONFIG_ENV};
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

fn tag_id(value: &Value) -> String {
    value["tag_id"].as_str().unwrap().to_owned()
}

fn tree_names(tree: &Value) -> Vec<String> {
    tree["tags"]
        .as_array()
        .unwrap()
        .iter()
        .map(|node| node["name"].as_str().unwrap().to_owned())
        .collect()
}

fn new_doc(mcp: &mut Mcp, title: &str) -> String {
    let created = mcp.tool(
        "node.create",
        json!({"kind":"doc","x":0,"y":0,"text":title}),
    );
    created["content_id"].as_str().unwrap().to_owned()
}

#[test]
fn tags_are_created_applied_and_listed_through_mcp() {
    let dir = tempfile::tempdir().unwrap();
    let mut mcp = Mcp::spawn(dir.path());
    let catalog = tag_id(&mcp.tool("tag.create", json!({"name":"catalog"})));
    let sku = tag_id(&mcp.tool("tag.create", json!({"name":"sku","parent_id":catalog})));
    let doc = new_doc(&mut mcp, "Shipment review");

    let applied = mcp.tool("tag.apply", json!({"target_id":doc,"tag_id":sku}));
    assert_eq!(applied["tag_id"], sku.as_str());

    let items = mcp.tool("tags.items", json!({"path":"catalog"}));
    assert_eq!(items["tag_id"], catalog.as_str());
    assert_eq!(items["items"][0]["target_id"], doc.as_str());
    assert_eq!(items["items"][0]["title"], "Shipment review");

    let of = mcp.tool("tags.of", json!({"target_id":doc}));
    assert_eq!(of["tags"][0]["path"], "catalog/sku");

    let tree = mcp.tool("tags.tree", json!({}));
    assert_eq!(tree_names(&tree), vec!["catalog"]);
    let catalog_node = &tree["tags"][0];
    assert_eq!(
        (
            catalog_node["count"].as_u64(),
            catalog_node["total"].as_u64()
        ),
        (Some(0), Some(1))
    );
    assert_eq!(catalog_node["children"][0]["count"], 1);
}

#[test]
fn applying_by_path_creates_missing_tags_only_with_create() {
    let dir = tempfile::tempdir().unwrap();
    let mut mcp = Mcp::spawn(dir.path());
    let doc = new_doc(&mut mcp, "Returns");

    let refused = mcp.tool_refused(
        "tag.apply",
        json!({"target_id":doc,"path":"orders/returns"}),
    );
    assert!(refused.contains("no tag at orders/returns"), "{refused}");
    assert_eq!(mcp.tool("tags.tree", json!({}))["tags"], json!([]));

    let applied = mcp.tool(
        "tag.apply",
        json!({"target_id":doc,"path":"orders/returns","create":true}),
    );
    assert!(applied["tag_id"].is_string());
    let tree = mcp.tool("tags.tree", json!({}));
    assert_eq!(tree["tags"][0]["children"][0]["path"], "orders/returns");
    assert_eq!(
        mcp.tool("tags.items", json!({"path":"orders"}))["items"][0]["target_id"],
        doc.as_str()
    );
}

#[test]
fn a_bad_target_creates_no_tags_when_applying_by_path() {
    let dir = tempfile::tempdir().unwrap();
    let mut mcp = Mcp::spawn(dir.path());
    let refused = mcp.tool_refused(
        "tag.apply",
        json!({"target_id":"not-an-item","path":"orders/returns","create":true}),
    );
    assert!(refused.contains("not a board, doc or post-it"), "{refused}");
    assert_eq!(mcp.tool("tags.tree", json!({}))["tags"], json!([]));
}

#[test]
fn tag_tools_reject_invalid_requests_with_a_message() {
    let dir = tempfile::tempdir().unwrap();
    let mut mcp = Mcp::spawn(dir.path());
    let parent = tag_id(&mcp.tool("tag.create", json!({"name":"ops"})));
    let child = tag_id(&mcp.tool("tag.create", json!({"name":"deploys","parent_id":parent})));

    assert!(
        mcp.tool_refused("tag.create", json!({"name":"a/b"}))
            .contains("'/'")
    );
    assert!(
        mcp.tool_refused("tag.create", json!({"name":"OPS"}))
            .contains("already exists")
    );
    assert!(
        mcp.tool_refused("tag.move", json!({"tag_id":parent,"parent_id":child}))
            .contains("descendant")
    );
    assert!(
        mcp.tool_refused("tags.items", json!({"tag_id":"nope"}))
            .contains("missing")
    );
    assert!(
        mcp.tool_refused("tags.items", json!({}))
            .contains("exactly one")
    );
    assert!(
        mcp.tool_refused("tags.items", json!({"tag_id":parent,"path":"ops"}))
            .contains("exactly one")
    );
    assert!(
        mcp.tool_refused("tag.apply", json!({"target_id":"nope","tag_id":parent}))
            .contains("not a board")
    );
}

#[test]
fn rename_move_archive_and_merge_follow_the_alias_rules() {
    let dir = tempfile::tempdir().unwrap();
    let mut mcp = Mcp::spawn(dir.path());
    let catalog = tag_id(&mcp.tool("tag.create", json!({"name":"catalog"})));
    let sku = tag_id(&mcp.tool("tag.create", json!({"name":"sku","parent_id":catalog})));
    let orders = tag_id(&mcp.tool("tag.create", json!({"name":"orders"})));
    let doc = new_doc(&mut mcp, "Orders");
    mcp.tool("tag.apply", json!({"target_id":doc,"tag_id":sku}));

    let renamed = mcp.tool("tag.rename", json!({"tag_id":catalog,"name":"fulfilment"}));
    assert_eq!(renamed["path"], "fulfilment");
    let moved = mcp.tool("tag.move", json!({"tag_id":sku}));
    assert_eq!(moved["path"], "sku");

    let merged = mcp.tool("tag.merge", json!({"from_id":sku,"into_id":orders}));
    assert!(merged["path"].is_null());
    let of = mcp.tool("tags.of", json!({"target_id":doc}));
    assert_eq!(of["tags"][0]["id"], orders.as_str());

    let archived = mcp.tool("tag.archive", json!({"tag_id":orders}));
    assert!(archived["path"].is_null());
    assert_eq!(
        mcp.tool("tags.of", json!({"target_id":doc}))["tags"],
        json!([])
    );
    assert_eq!(
        tree_names(&mcp.tool("tags.tree", json!({}))),
        vec!["fulfilment"]
    );

    let removed = mcp.tool("tag.remove", json!({"target_id":doc,"tag_id":orders}));
    assert_eq!(removed["tag_id"], orders.as_str());
}

#[test]
fn tags_survive_a_restart_of_the_server() {
    let dir = tempfile::tempdir().unwrap();
    let doc = {
        let mut mcp = Mcp::spawn(dir.path());
        let tag = tag_id(&mcp.tool("tag.create", json!({"name":"kept"})));
        let doc = new_doc(&mut mcp, "Returns policy");
        mcp.tool("tag.apply", json!({"target_id":doc,"tag_id":tag}));
        doc
    };
    let mut mcp = Mcp::spawn(dir.path());
    let items = mcp.tool("tags.items", json!({"path":"kept"}));
    assert_eq!(items["items"][0]["target_id"], doc.as_str());
}

#[test]
fn untagged_lists_items_until_they_get_an_active_tag() {
    let dir = tempfile::tempdir().unwrap();
    let mut mcp = Mcp::spawn(dir.path());
    let doc = new_doc(&mut mcp, "Gift wrap idea");
    let untagged_ids = |mcp: &mut Mcp| -> Vec<String> {
        mcp.tool("tags.untagged", json!({}))["items"]
            .as_array()
            .unwrap()
            .iter()
            .map(|item| item["target_id"].as_str().unwrap().to_owned())
            .collect()
    };
    assert!(untagged_ids(&mut mcp).contains(&doc));

    let tag = tag_id(&mcp.tool("tag.create", json!({"name":"ideas"})));
    mcp.tool("tag.apply", json!({"target_id":doc,"tag_id":tag}));
    assert!(!untagged_ids(&mut mcp).contains(&doc));

    mcp.tool("tag.archive", json!({"tag_id":tag}));
    assert!(untagged_ids(&mut mcp).contains(&doc));
}

#[test]
#[expect(
    clippy::cognitive_complexity,
    reason = "legacy: over the complexity limit; shrink it, never grow it"
)]
fn knowledge_search_finds_items_by_text_tags_kind_and_placement() {
    let dir = tempfile::tempdir().unwrap();
    let mut mcp = Mcp::spawn(dir.path());
    let shipment = new_doc(&mut mcp, "Shipment review");
    let postit = mcp.tool(
        "node.create",
        json!({"kind":"postit","x":400,"y":0,"text":"shipment follow-up"}),
    )["content_id"]
        .as_str()
        .unwrap()
        .to_owned();
    mcp.tool(
        "tag.apply",
        json!({"target_id":shipment,"path":"catalog/sku","create":true}),
    );

    let found = mcp.tool("knowledge.search", json!({"query":"ship"}));
    let items = found["items"].as_array().unwrap();
    assert_eq!(items.len(), 2, "{found}");
    let doc = items
        .iter()
        .find(|item| item["content_id"] == shipment.as_str())
        .unwrap();
    assert_eq!(doc["kind"], "doc");
    assert_eq!(doc["title"], "Shipment review");
    assert_eq!(doc["tags"][0]["path"], "catalog/sku");
    let board_id = doc["placements"][0]["board_id"]
        .as_str()
        .unwrap()
        .to_owned();
    assert!(doc["placements"][0]["node_id"].is_string());

    let by_tag = mcp.tool("knowledge.search", json!({"tags":["catalog"]}));
    assert_eq!(by_tag["items"].as_array().unwrap().len(), 1);
    assert_eq!(by_tag["items"][0]["content_id"], shipment.as_str());
    let postits = mcp.tool(
        "knowledge.search",
        json!({"query":"shipment","kind":"postit"}),
    );
    assert_eq!(postits["items"][0]["content_id"], postit.as_str());
    assert_eq!(postits["items"].as_array().unwrap().len(), 1);
    let on_board = mcp.tool("knowledge.search", json!({"board_id":board_id,"limit":1}));
    assert_eq!(on_board["items"].as_array().unwrap().len(), 1);
    let unplaced = mcp.tool("knowledge.search", json!({"unplaced":true}));
    assert_eq!(unplaced["items"], json!([]));

    let refused = mcp.tool_refused(
        "knowledge.search",
        json!({"board_id":board_id,"unplaced":true}),
    );
    assert!(refused.contains("not both"), "{refused}");
    let refused = mcp.tool_refused("knowledge.search", json!({"tags":["nope"]}));
    assert!(refused.contains("nope"), "{refused}");

    let boards = mcp.tool("boards.list", json!({}));
    let board = &boards["boards"][0];
    assert_eq!(board["board_id"], board_id.as_str());
    assert_eq!(board["tags"], json!([]));
    mcp.tool("tag.apply", json!({"target_id":board_id,"path":"catalog"}));
    let boards = mcp.tool("boards.list", json!({}));
    assert_eq!(boards["boards"][0]["tags"][0]["path"], "catalog");
    assert!(boards["boards"][0]["pinned"].is_boolean());
}

#[test]
fn node_create_places_existing_content_on_another_board() {
    let dir = tempfile::tempdir().unwrap();
    let mut mcp = Mcp::spawn(dir.path());
    let doc = new_doc(&mut mcp, "Checkout steps");
    let other = mcp.tool("boards.create", json!({"title":"Peak season retro"}))["board_id"]
        .as_str()
        .unwrap()
        .to_owned();

    let placed = mcp.tool(
        "node.create",
        json!({"board_id":other,"content_id":doc,"x":10,"y":20}),
    );
    assert_eq!(placed["content_id"], doc.as_str());
    assert_eq!(placed["board_id"], other.as_str());
    let found = mcp.tool("knowledge.search", json!({"query":"checkout"}));
    assert_eq!(found["items"].as_array().unwrap().len(), 1, "never a copy");
    assert_eq!(found["items"][0]["placements"].as_array().unwrap().len(), 2);

    let refused = mcp.tool_refused(
        "node.create",
        json!({"board_id":other,"content_id":doc,"kind":"postit","x":0,"y":0}),
    );
    assert!(refused.contains("is a doc"), "{refused}");
    let refused = mcp.tool_refused(
        "node.create",
        json!({"board_id":other,"content_id":doc,"text":"x","x":0,"y":0}),
    );
    assert!(refused.contains("text is for new content"), "{refused}");
    let refused = mcp.tool_refused("node.create", json!({"x":0,"y":0}));
    assert!(refused.contains("give kind"), "{refused}");
    let refused = mcp.tool_refused(
        "node.create",
        json!({"content_id":"01a1ff69-0000-7000-8000-000000000000","x":0,"y":0}),
    );
    assert!(refused.contains("not in the store"), "{refused}");
}
