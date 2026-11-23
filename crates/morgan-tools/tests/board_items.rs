//! Board item tools (#150) and the original board tools on a board that lives on the op log.

use morgan_core::Store;
use morgan_core::board::NodeKind;
use morgan_tools::{Actor, Caller, Registry, ToolError};
use serde_json::{Value, json};

struct Fixture {
    _dir: tempfile::TempDir,
    store: Store,
    registry: Registry,
    caller: Caller,
    board: String,
}

impl Fixture {
    /// Maya's "Summer sale launch" board with one document, moved onto the op log.
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let mut store = Store::open(&dir.path().join("morgan.sqlite3")).unwrap();
        let mut opened = store.create_board("Summer sale launch").unwrap();
        opened
            .create_node(NodeKind::Doc, "Launch checklist", 0.0, 0.0)
            .unwrap();
        store.save(&mut opened).unwrap();
        let board = opened.board.id().to_owned();
        assert!(store.migrate_board(&board).unwrap());
        Self {
            _dir: dir,
            store,
            registry: Registry::standard(),
            caller: Caller::new(Actor::claude_code()),
            board,
        }
    }

    fn call(&mut self, name: &str, mut args: Value) -> Result<Value, ToolError> {
        args["board_id"] = json!(self.board);
        self.registry
            .call(&mut self.store, &self.caller, name, args)
    }

    fn ops(&self) -> usize {
        self.store.board_ops_since(&self.board, 0).unwrap().len()
    }
}

#[test]
fn create_writes_nodes_and_a_connector_between_them_in_one_batch() {
    let mut fx = Fixture::new();
    let created = fx
        .call(
            "board.items.create",
            json!({ "items": [
                { "type": "node", "fields": { "kind": "postit", "x": 400, "y": 0 }, "text": "20% off for members" },
                { "type": "node", "fields": { "kind": "doc", "x": 800, "y": 0 }, "text": "Discount rules" },
                { "type": "connector", "fields": { "from": { "item": 0 }, "to": { "item": 1 }, "label": "explains" } },
                { "type": "shape", "fields": { "x": 0, "y": 400, "w": 120, "h": 80 } }
            ]}),
        )
        .unwrap();
    let ids: Vec<String> = serde_json::from_value(created["ids"].clone()).unwrap();
    assert_eq!(ids.len(), 4);

    let read = fx.call("board.read", json!({})).unwrap();
    assert_eq!(read["title"], "Summer sale launch");
    let texts: Vec<&str> = read["nodes"]
        .as_array()
        .unwrap()
        .iter()
        .map(|node| node["text"].as_str().unwrap())
        .collect();
    assert!(texts.contains(&"20% off for members"));
    assert!(texts.contains(&"Discount rules"));
    assert_eq!(read["connections"][0]["from_node"], ids[0]);
    assert_eq!(read["connections"][0]["to_node"], ids[1]);
    assert_eq!(read["connections"][0]["label"], "explains");
    assert_eq!(read["items"][0]["type"], "shape");

    let batches: std::collections::BTreeSet<String> = fx
        .store
        .board_ops_since(&fx.board, 0)
        .unwrap()
        .into_iter()
        .filter(|op| op.message.as_deref() == Some("mcp:claude-code"))
        .map(|op| op.batch_id)
        .collect();
    assert_eq!(batches.len(), 1, "one call, one batch");
}

#[test]
fn an_invalid_item_writes_nothing_and_names_the_item_and_field() {
    let mut fx = Fixture::new();
    let before = fx.ops();
    let error = fx
        .call(
            "board.items.create",
            json!({ "items": [
                { "type": "shape", "fields": { "x": 0, "y": 0, "w": 100, "h": 60 } },
                { "type": "shape", "fields": { "x": 0, "y": 0, "w": -1, "h": 60 } }
            ]}),
        )
        .unwrap_err();
    assert!(matches!(error, ToolError::InvalidParams(_)));
    assert!(error.message().contains("item 1: w"), "{}", error.message());
    assert_eq!(fx.ops(), before);

    let error = fx
        .call(
            "board.items.create",
            json!({ "items": [{ "type": "connector", "fields": { "from": { "id": "nope" }, "to": { "x": 1, "y": 2 } } }] }),
        )
        .unwrap_err();
    assert!(
        error.message().contains("item 0: from"),
        "{}",
        error.message()
    );
    assert_eq!(fx.ops(), before);
}

#[test]
fn update_moves_items_and_refuses_fixed_fields() {
    let mut fx = Fixture::new();
    let node = fx.call("board.read", json!({})).unwrap()["nodes"][0]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    fx.call(
        "board.items.update",
        json!({ "updates": [{ "id": node, "fields": { "x": 120, "y": 40 } }] }),
    )
    .unwrap();
    let read = fx.call("board.read", json!({})).unwrap();
    assert_eq!(read["nodes"][0]["x"], 120.0);

    let error = fx
        .call(
            "board.items.update",
            json!({ "updates": [{ "id": node, "fields": { "content_id": "other" } }] }),
        )
        .unwrap_err();
    assert!(error.message().contains("content_id"));
    let error = fx
        .call(
            "board.items.update",
            json!({ "updates": [{ "id": "missing", "fields": { "x": 1 } }] }),
        )
        .unwrap_err();
    assert!(error.message().contains("item 0: id"));
}

#[test]
fn archive_takes_bound_connectors_along_and_keeps_the_document() {
    let mut fx = Fixture::new();
    let created = fx
        .call(
            "board.items.create",
            json!({ "items": [
                { "type": "node", "fields": { "kind": "postit", "x": 400, "y": 0 }, "text": "Ends Friday" },
                { "type": "shape", "fields": { "x": 0, "y": 300, "w": 100, "h": 60 } },
                { "type": "connector", "fields": { "from": { "item": 0 }, "to": { "item": 1 } } }
            ]}),
        )
        .unwrap();
    let ids: Vec<String> = serde_json::from_value(created["ids"].clone()).unwrap();
    let archived = fx
        .call("board.items.archive", json!({ "ids": [ids[1]] }))
        .unwrap();
    assert_eq!(archived["ids"], json!([ids[1], ids[2]]));
    let read = fx.call("board.read", json!({})).unwrap();
    assert_eq!(read["connections"], json!([]));
    assert!(read.get("items").is_none());

    fx.call(
        "board.items.update",
        json!({ "updates": [{ "id": ids[1], "fields": { "archived_at": null } }] }),
    )
    .unwrap();
    let read = fx.call("board.read", json!({})).unwrap();
    assert_eq!(read["items"][0]["id"], ids[1]);
}

#[test]
fn read_by_region_or_frame_returns_only_the_items_inside() {
    let mut fx = Fixture::new();
    let created = fx
        .call(
            "board.items.create",
            json!({ "items": [
                { "type": "frame", "fields": { "x": 1000, "y": 1000, "w": 500, "h": 500 } },
                { "type": "shape", "fields": { "x": 1100, "y": 1100, "w": 50, "h": 50 } },
                { "type": "shape", "fields": { "x": 5000, "y": 5000, "w": 50, "h": 50 } },
                { "type": "connector", "fields": { "from": { "x": 1200, "y": 1200 }, "to": { "x": 9000, "y": 9000 } } }
            ]}),
        )
        .unwrap();
    let ids: Vec<String> = serde_json::from_value(created["ids"].clone()).unwrap();

    let read = fx
        .call(
            "board.read",
            json!({ "region": { "x": 1050, "y": 1050, "w": 200, "h": 200 } }),
        )
        .unwrap();
    let found: Vec<&str> = read["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|item| item["id"].as_str().unwrap())
        .collect();
    assert_eq!(found.len(), 2, "the frame and the small shape");
    assert!(found.contains(&ids[0].as_str()) && found.contains(&ids[1].as_str()));
    assert_eq!(read["nodes"], json!([]), "the document sits at 0, 0");
    assert_eq!(read["connections"].as_array().unwrap().len(), 1);

    let read = fx
        .call("board.read", json!({ "frame_id": ids[0] }))
        .unwrap();
    assert_eq!(read["items"].as_array().unwrap().len(), 2);
    let error = fx
        .call("board.read", json!({ "frame_id": ids[1] }))
        .unwrap_err();
    assert!(error.message().contains("not a frame"));
}

#[test]
fn a_large_board_says_how_to_narrow_the_read() {
    let mut fx = Fixture::new();
    let items: Vec<Value> = (0..501)
        .map(|i| json!({ "type": "shape", "fields": { "x": i * 10, "y": 0, "w": 5, "h": 5 } }))
        .collect();
    fx.call("board.items.create", json!({ "items": items }))
        .unwrap();
    let read = fx.call("board.read", json!({})).unwrap();
    assert!(read["note"].as_str().unwrap().contains("region"));
    assert_eq!(read["nodes"], json!([]));
}

#[test]
fn the_original_tools_write_to_the_op_log() {
    let mut fx = Fixture::new();
    let postit = fx
        .call(
            "postit.create",
            json!({ "x": 10, "y": 20, "text": "Ask Maya" }),
        )
        .unwrap();
    let doc = fx
        .call(
            "node.create",
            json!({ "kind": "doc", "x": 300, "y": 20, "text": "Price sheet" }),
        )
        .unwrap();
    fx.call(
        "node.move",
        json!({ "node_id": postit["node_id"], "x": 50, "y": 60 }),
    )
    .unwrap();
    let connection = fx
        .call(
            "connection.create",
            json!({ "from_node": postit["node_id"], "to_node": doc["node_id"], "label": "feeds" }),
        )
        .unwrap();
    let placed = fx
        .call(
            "node.create",
            json!({ "content_id": doc["content_id"], "x": 900, "y": 0 }),
        )
        .unwrap();
    assert_eq!(placed["content_id"], doc["content_id"]);

    let read = fx.call("board.read", json!({})).unwrap();
    let nodes = read["nodes"].as_array().unwrap();
    assert_eq!(nodes.len(), 4);
    let moved = nodes
        .iter()
        .find(|node| node["id"] == postit["node_id"])
        .unwrap();
    assert_eq!(
        (moved["x"].as_f64(), moved["y"].as_f64()),
        (Some(50.0), Some(60.0))
    );
    assert_eq!(moved["kind"], "postit");
    assert_eq!(read["connections"][0]["id"], connection["connection_id"]);

    let error = fx
        .call(
            "node.create",
            json!({ "content_id": postit["content_id"], "x": 0, "y": 0 }),
        )
        .unwrap_err();
    assert!(error.message().contains("note"), "{}", error.message());

    fx.call("postit.promote", json!({ "node_id": postit["node_id"] }))
        .unwrap_or_else(|error| panic!("{}", error.message()));
    let read = fx.call("board.read", json!({})).unwrap();
    let promoted = read["nodes"]
        .as_array()
        .unwrap()
        .iter()
        .find(|node| node["id"] == postit["node_id"])
        .unwrap()
        .clone();
    assert_eq!(promoted["kind"], "doc");
}

#[test]
fn item_tools_refuse_a_board_still_on_automerge() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = Store::open(&dir.path().join("morgan.sqlite3")).unwrap();
    let board = store
        .create_board("Lumen & Co. ideas")
        .unwrap()
        .board
        .id()
        .to_owned();
    let error = Registry::standard()
        .call(
            &mut store,
            &Caller::new(Actor::claude_code()),
            "board.items.create",
            json!({ "board_id": board, "items": [{ "type": "shape", "fields": { "x": 0, "y": 0, "w": 1, "h": 1 } }] }),
        )
        .unwrap_err();
    assert!(error.message().contains("new board engine"));
}

#[test]
fn read_names_the_tools_of_each_kind_and_skips_a_kind_from_a_newer_build() {
    let mut fx = Fixture::new();
    let node = json!({ "type": "node", "kind": "whiteboard-video", "content_id": "v1", "x": 0, "y": 600, "w": 320, "h": 180, "mode": "minimized", "z": "b0" });
    fx.store
        .write_board_ops(
            &fx.board,
            "0198c1a2-0000-7000-8000-0000000000bb",
            &[morgan_core::board_log::OpInput {
                record_id: "0198c1a2-0000-7000-8000-0000000000aa".to_owned(),
                record_type: "node".to_owned(),
                set: node.as_object().unwrap().clone(),
            }],
        )
        .unwrap();
    let read = fx.call("board.read", json!({})).unwrap();
    let kinds: Vec<&str> = read["nodes"]
        .as_array()
        .unwrap()
        .iter()
        .map(|node| node["kind"].as_str().unwrap())
        .collect();
    assert_eq!(kinds, ["doc"]);
    assert_eq!(read["kind_tools"]["doc"][0], "doc.read");
    assert!(read["kind_tools"].get("postit").is_none());
}

fn shape_fields(fx: &mut Fixture) -> Value {
    fx.call("board.read", json!({})).unwrap()["items"][0]["fields"].clone()
}

#[test]
fn a_shape_takes_its_type_size_and_text_from_the_call() {
    let mut fx = Fixture::new();
    // The sample shop: a payment flow drawn as a diamond and a database.
    let created = fx
        .call(
            "board.items.create",
            json!({ "items": [
                { "type": "shape", "fields": { "x": 0, "y": 400 } },
                { "type": "shape", "fields": { "shape": "cylinder", "x": 300, "y": 400, "style": { "fill": "blue", "dash": "dashed" } }, "text": "Orders database" },
                { "type": "shape", "fields": { "shape": "diamond", "x": 600, "y": 400, "w": 200, "h": 150, "text": "Paid?" } }
            ]}),
        )
        .unwrap();
    assert_eq!(created["ids"].as_array().unwrap().len(), 3);
    let read = fx.call("board.read", json!({})).unwrap();
    let items = read["items"].as_array().unwrap();
    assert!(items.iter().all(|item| item["type"] == "shape"));
    let by_text = |text: &str| {
        items
            .iter()
            .find(|item| item["fields"]["text"] == text)
            .unwrap_or_else(|| panic!("no shape says {text}"))["fields"]
            .clone()
    };
    let database = by_text("Orders database");
    assert_eq!(database["shape"], "cylinder");
    assert_eq!(
        (database["w"].as_f64(), database["h"].as_f64()),
        (Some(120.0), Some(140.0))
    );
    assert_eq!(
        database["style"],
        json!({ "fill": "blue", "dash": "dashed" })
    );
    let diamond = by_text("Paid?");
    assert_eq!(
        (diamond["w"].as_f64(), diamond["h"].as_f64()),
        (Some(200.0), Some(150.0))
    );
    let plain = items
        .iter()
        .find(|item| item["fields"].get("text").is_none())
        .unwrap();
    assert_eq!(plain["fields"]["shape"], "rectangle");
    assert_eq!(plain["fields"]["w"].as_f64(), Some(160.0));
}

#[test]
fn a_shape_with_a_bad_type_style_or_text_is_refused_naming_the_field() {
    let mut fx = Fixture::new();
    let before = fx.ops();
    let refused = |fx: &mut Fixture, fields: Value, expect: &str| {
        let error = fx
            .call(
                "board.items.create",
                json!({ "items": [{ "type": "shape", "fields": fields }] }),
            )
            .unwrap_err();
        assert!(error.message().contains(expect), "{}", error.message());
    };
    refused(
        &mut fx,
        json!({ "x": 0, "y": 0, "shape": "hexagon" }),
        "item 0: shape",
    );
    refused(
        &mut fx,
        json!({ "x": 0, "y": 0, "style": { "fill": "magenta" } }),
        "fill must be none or one of",
    );
    refused(
        &mut fx,
        json!({ "x": 0, "y": 0, "style": { "glow": 1 } }),
        "glow is not a style key",
    );
    refused(
        &mut fx,
        json!({ "x": 0, "y": 0, "style": { "stroke_width": 3 } }),
        "stroke_width",
    );
    refused(
        &mut fx,
        json!({ "x": 0, "y": 0, "style": { "opacity": 0 } }),
        "opacity",
    );
    refused(
        &mut fx,
        json!({ "x": 0, "y": 0, "style": "red" }),
        "item 0: style",
    );
    refused(
        &mut fx,
        json!({ "x": 0, "y": 0, "text": 7 }),
        "item 0: text",
    );
    refused(&mut fx, json!({ "y": 0 }), "item 0: x");
    let twice = fx
        .call(
            "board.items.create",
            json!({ "items": [{ "type": "shape", "fields": { "x": 0, "y": 0, "text": "a" }, "text": "b" }] }),
        )
        .unwrap_err();
    assert!(
        twice.message().contains("item 0: text"),
        "{}",
        twice.message()
    );
    assert_eq!(fx.ops(), before, "a refused call writes nothing");
}

#[test]
fn update_restyles_a_shape_and_unsets_its_style() {
    let mut fx = Fixture::new();
    let id = fx
        .call(
            "board.items.create",
            json!({ "items": [{ "type": "shape", "fields": { "x": 0, "y": 0, "text": "Ship it" } }] }),
        )
        .unwrap()["ids"][0]
        .as_str()
        .unwrap()
        .to_owned();
    fx.call(
        "board.items.update",
        json!({ "updates": [{ "id": id, "fields": { "shape": "ellipse", "text": "Shipped", "style": { "fill": "green", "stroke": "teal", "stroke_width": 4, "opacity": 0.5 } } }] }),
    )
    .unwrap();
    let fields = shape_fields(&mut fx);
    assert_eq!(fields["shape"], "ellipse");
    assert_eq!(fields["text"], "Shipped");
    assert_eq!(fields["style"]["stroke_width"], 4);
    fx.call(
        "board.items.update",
        json!({ "updates": [{ "id": id, "fields": { "style": null, "text": null } }] }),
    )
    .unwrap();
    let fields = shape_fields(&mut fx);
    assert!(
        fields.get("style").is_none() && fields.get("text").is_none(),
        "{fields}"
    );
    let error = fx
        .call(
            "board.items.update",
            json!({ "updates": [{ "id": id, "fields": { "style": { "dash": "wavy" } } }] }),
        )
        .unwrap_err();
    assert!(
        error.message().contains("dash must be one of"),
        "{}",
        error.message()
    );
}

fn connector_view(fx: &mut Fixture) -> Value {
    fx.call("board.read", json!({})).unwrap()["connections"][0].clone()
}

#[test]
fn a_connector_binds_any_item_with_anchors_or_ends_free_and_reads_back() {
    let mut fx = Fixture::new();
    // The sample shop's checkout flow: a shape arrows to a free point beside it.
    let created = fx
        .call(
            "board.items.create",
            json!({ "items": [
                { "type": "shape", "fields": { "x": 0, "y": 400 }, "text": "Checkout" },
                { "type": "shape", "fields": { "shape": "diamond", "x": 300, "y": 400 }, "text": "Paid?" },
                { "type": "connector", "fields": {
                    "from": { "item": 0, "anchor": "right" },
                    "to": { "item": 1, "anchor": { "x": 0, "y": 0.5 } },
                    "routing": "elbow", "arrows": { "to": "triangle" }, "label": "pay", "label_at": 0.25,
                    "style": { "stroke": "blue", "dash": "dashed" }
                } }
            ]}),
        )
        .unwrap();
    let ids: Vec<&str> = created["ids"]
        .as_array()
        .unwrap()
        .iter()
        .map(|id| id.as_str().unwrap())
        .collect();
    let view = connector_view(&mut fx);
    assert_eq!(view["from_node"], ids[0]);
    assert_eq!(view["to_node"], ids[1]);
    assert_eq!(view["label"], "pay");
    assert_eq!(
        view["fields"]["from"],
        json!({ "id": ids[0], "anchor": "right" })
    );
    assert_eq!(view["fields"]["to"]["anchor"], json!({ "x": 0, "y": 0.5 }));
    assert_eq!(view["fields"]["routing"], "elbow");
    assert_eq!(view["fields"]["arrows"], json!({ "to": "triangle" }));
    // Freeing the `to` end: no bound item, the point stays.
    fx.call(
        "board.items.update",
        json!({ "updates": [{ "id": ids[2], "fields": { "to": { "x": 700, "y": 450 }, "routing": "curved", "bend": null } }] }),
    )
    .unwrap();
    let view = connector_view(&mut fx);
    assert!(view.get("to_node").is_none(), "{view}");
    assert_eq!(view["fields"]["to"], json!({ "x": 700, "y": 450 }));
    assert_eq!(view["fields"]["routing"], "curved");
}

#[test]
fn a_connector_with_a_bad_end_routing_arrow_or_style_is_refused() {
    let mut fx = Fixture::new();
    let doc = fx.call("board.read", json!({})).unwrap()["nodes"][0]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let before = fx.ops();
    let refused = |fx: &mut Fixture, fields: Value, expect: &str| {
        let error = fx
            .call(
                "board.items.create",
                json!({ "items": [{ "type": "connector", "fields": fields }] }),
            )
            .unwrap_err();
        assert!(error.message().contains(expect), "{}", error.message());
    };
    let free = json!({ "x": 0, "y": 0 });
    refused(
        &mut fx,
        json!({ "from": { "id": doc, "anchor": "north" }, "to": free }),
        "anchor must be one of",
    );
    refused(
        &mut fx,
        json!({ "from": { "id": doc, "anchor": { "x": 2, "y": 0 } }, "to": free }),
        "anchor must be one of",
    );
    refused(
        &mut fx,
        json!({ "from": { "id": doc, "side": "top" }, "to": free }),
        "side is not part of a bound end",
    );
    refused(
        &mut fx,
        json!({ "from": { "x": 0 }, "to": free }),
        "item 0: from",
    );
    refused(
        &mut fx,
        json!({ "from": free, "to": free, "routing": "zigzag" }),
        "routing must be one of",
    );
    refused(
        &mut fx,
        json!({ "from": free, "to": free, "arrows": { "to": "star" } }),
        "arrows must be",
    );
    refused(
        &mut fx,
        json!({ "from": free, "to": free, "label_at": 1.5 }),
        "label_at must be from 0 to 1",
    );
    refused(
        &mut fx,
        json!({ "from": free, "to": free, "style": { "fill": "red" } }),
        "fill is not a connector style key",
    );
    refused(
        &mut fx,
        json!({ "from": free, "to": free, "bend": "up" }),
        "bend must be a finite number",
    );
    assert_eq!(fx.ops(), before, "a refused call writes nothing");
}

fn text_item(fx: &mut Fixture) -> Value {
    let read = fx.call("board.read", json!({})).unwrap();
    read["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|item| item["type"] == "text")
        .cloned()
        .expect("a text item")
}

#[test]
fn a_text_item_takes_plain_or_rich_text_and_reads_back_as_plain_text() {
    let mut fx = Fixture::new();
    let id = fx
        .call(
            "board.items.create",
            json!({ "items": [{ "type": "text", "fields": { "x": 0, "y": -200, "size": 32 }, "text": "Summer sale\nStarts Friday" }] }),
        )
        .unwrap()["ids"][0]
        .as_str()
        .unwrap()
        .to_owned();
    let item = text_item(&mut fx);
    assert_eq!(item["text"], "Summer sale\nStarts Friday");
    assert_eq!(
        item["fields"]["blocks"][1],
        json!({ "type": "paragraph", "runs": [{ "text": "Starts Friday" }] })
    );
    assert!(item["fields"].get("wrap").is_none(), "no width: it grows");
    let (w, h) = (
        item["fields"]["w"].as_f64().unwrap(),
        item["fields"]["h"].as_f64().unwrap(),
    );
    assert!(w > 100.0 && h > 64.0, "{w} x {h}");
    // Rich text with a width: it wraps there.
    let blocks = json!([
        { "type": "paragraph", "runs": [
            { "text": "20% off", "marks": ["bold", { "color": "red" }] },
            { "text": " for members, see ", "marks": [] },
            { "text": "the rules", "marks": [{ "link": "https://example.com/rules" }] }
        ] },
        { "type": "check", "checked": true, "runs": [{ "text": "Banner", "marks": ["strike"] }] },
        { "type": "bullet", "runs": [] }
    ]);
    fx.call(
        "board.items.update",
        json!({ "updates": [{ "id": id, "fields": { "blocks": blocks, "align": "center", "w": 240, "wrap": true } }] }),
    )
    .unwrap();
    let item = text_item(&mut fx);
    assert_eq!(item["text"], "20% off for members, see the rules\nBanner\n");
    assert_eq!(item["fields"]["align"], "center");
}

#[test]
fn a_text_item_with_bad_blocks_size_or_align_is_refused() {
    let mut fx = Fixture::new();
    let before = fx.ops();
    let refused = |fx: &mut Fixture, fields: Value, expect: &str| {
        let error = fx
            .call(
                "board.items.create",
                json!({ "items": [{ "type": "text", "fields": fields }] }),
            )
            .unwrap_err();
        assert!(error.message().contains(expect), "{}", error.message());
    };
    let run =
        |marks: Value| json!([{ "type": "paragraph", "runs": [{ "text": "Hi", "marks": marks }] }]);
    refused(&mut fx, json!({ "x": 0, "y": 0 }), "item 0: blocks");
    refused(
        &mut fx,
        json!({ "x": 0, "y": 0, "blocks": [] }),
        "1 to 500 blocks",
    );
    refused(
        &mut fx,
        json!({ "x": 0, "y": 0, "blocks": [{ "type": "heading", "runs": [] }] }),
        "block 0: a block type must be one of",
    );
    refused(
        &mut fx,
        json!({ "x": 0, "y": 0, "blocks": [{ "type": "paragraph", "checked": true, "runs": [] }] }),
        "checked is a true or false on a check block",
    );
    refused(
        &mut fx,
        json!({ "x": 0, "y": 0, "blocks": run(json!(["underline"])) }),
        "a mark must be one of",
    );
    refused(
        &mut fx,
        json!({ "x": 0, "y": 0, "blocks": run(json!([{ "link": "javascript:alert(1)" }])) }),
        "a link must be an http",
    );
    refused(
        &mut fx,
        json!({ "x": 0, "y": 0, "blocks": run(json!([{ "color": "pink" }])) }),
        "color must be one of",
    );
    refused(
        &mut fx,
        json!({ "x": 0, "y": 0, "blocks": [{ "type": "paragraph", "runs": [{ "words": "Hi" }] }] }),
        "a run needs its text",
    );
    refused(
        &mut fx,
        json!({ "x": 0, "y": 0, "blocks": run(json!([])), "size": 2 }),
        "size must be from",
    );
    refused(
        &mut fx,
        json!({ "x": 0, "y": 0, "blocks": run(json!([])), "align": "justify" }),
        "align must be one of",
    );
    let twice = fx
        .call(
            "board.items.create",
            json!({ "items": [{ "type": "text", "fields": { "x": 0, "y": 0, "blocks": run(json!([])) }, "text": "Hi" }] }),
        )
        .unwrap_err();
    assert!(
        twice.message().contains("given twice"),
        "{}",
        twice.message()
    );
    assert_eq!(fx.ops(), before, "a refused call writes nothing");
}
