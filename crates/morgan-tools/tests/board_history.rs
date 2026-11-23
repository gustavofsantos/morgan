//! Board history tools (#154): `board.history`, `board.read` at a seq and `board.restore`.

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
    /// Maya's "Summer sale launch" board with the "Launch checklist" document, on the op log.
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

    fn add_shapes(&mut self, count: usize) -> Value {
        let items: Vec<Value> = (0..count)
            .map(|n| json!({ "type": "shape", "fields": { "x": n * 200, "y": 300, "w": 120, "h": 80 } }))
            .collect();
        self.call("board.items.create", json!({ "items": items }))
            .unwrap()
    }
}

#[test]
fn history_lists_batches_with_writer_and_summary() {
    let mut fx = Fixture::new();
    fx.add_shapes(4);
    let history = fx.call("board.history", json!({})).unwrap();
    let entries = history["entries"].as_array().unwrap();
    assert_eq!(entries[0]["writer"], "Claude Code");
    assert_eq!(entries[0]["writer_kind"], "agent");
    assert_eq!(entries[0]["summary"], "added 4 shapes");
    assert_eq!(entries[0]["ops"], 4);
    let last = entries.last().unwrap();
    assert_eq!(last["summary"], "imported the board");
    assert_eq!(last["writer_kind"], "import");
    assert!(history.get("next_before").is_none());

    let page = fx.call("board.history", json!({ "limit": 1 })).unwrap();
    assert_eq!(page["entries"].as_array().unwrap().len(), 1);
    let before = page["next_before"].clone();
    let older = fx
        .call("board.history", json!({ "before": before }))
        .unwrap();
    assert_eq!(older["entries"][0]["summary"], "imported the board");
}

#[test]
fn read_at_a_seq_shows_the_board_then() {
    let mut fx = Fixture::new();
    let history = fx.call("board.history", json!({})).unwrap();
    let imported = history["entries"][0]["seq_last"].as_i64().unwrap();
    fx.add_shapes(2);
    fx.store.rename_board(&fx.board.clone(), "Sale v2").unwrap();

    let then = fx
        .call("board.read", json!({ "at_seq": imported }))
        .unwrap();
    assert_eq!(then["title"], "Summer sale launch");
    assert!(then.get("items").is_none(), "no shapes yet");
    assert_eq!(then["nodes"][0]["text"], "Launch checklist");
    let now = fx.call("board.read", json!({})).unwrap();
    assert_eq!(now["title"], "Sale v2");
    assert_eq!(now["items"].as_array().unwrap().len(), 2);
}

#[test]
fn restore_goes_back_and_shows_in_history() {
    let mut fx = Fixture::new();
    let history = fx.call("board.history", json!({})).unwrap();
    let imported = history["entries"][0]["seq_last"].as_i64().unwrap();
    fx.add_shapes(3);

    let restored = fx
        .call("board.restore", json!({ "at_seq": imported }))
        .unwrap();
    assert_eq!(restored["restored"], true);
    assert!(restored["seq_last"].as_i64().unwrap() > imported);
    let now = fx.call("board.read", json!({})).unwrap();
    assert!(now.get("items").is_none(), "the shapes are archived");
    let newest = &fx.call("board.history", json!({})).unwrap()["entries"][0];
    assert_eq!(newest["writer"], "Claude Code");
    assert_eq!(newest["summary"], "removed 3 shapes");

    let again = fx
        .call("board.restore", json!({ "at_seq": imported }))
        .unwrap();
    assert_eq!(again["restored"], false);
    assert!(again.get("seq_last").is_none());
}

#[test]
fn history_refuses_a_board_without_an_op_log() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = Store::open(&dir.path().join("morgan.sqlite3")).unwrap();
    let board = store
        .create_board("Summer sale launch")
        .unwrap()
        .board
        .id()
        .to_owned();
    let registry = Registry::standard();
    let caller = Caller::new(Actor::claude_code());
    for (tool, args) in [
        ("board.history", json!({ "board_id": board })),
        ("board.restore", json!({ "board_id": board, "at_seq": 1 })),
        ("board.read", json!({ "board_id": board, "at_seq": 1 })),
    ] {
        let error = registry.call(&mut store, &caller, tool, args).unwrap_err();
        assert!(
            error.message().contains("no history yet"),
            "{tool}: {}",
            error.message()
        );
    }
}
