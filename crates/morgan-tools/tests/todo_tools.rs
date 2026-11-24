//! The todo list tools (#167): create on a board, read, add, tick, move and remove, as the
//! sample shop's launch checklist.

use morgan_core::Store;
use morgan_tools::{AGENT_TOOLS, Actor, Caller, Registry};
use serde_json::{Value, json};

fn call(store: &mut Store, tool: &str, args: Value) -> Result<Value, morgan_tools::ToolError> {
    Registry::standard().call(store, &Caller::new(Actor::claude_code()), tool, args)
}

fn board() -> (tempfile::TempDir, Store, String) {
    let dir = tempfile::tempdir().unwrap();
    let mut store = Store::open(&dir.path().join("morgan.sqlite3")).unwrap();
    let board = store.create_op_board("Launch").unwrap();
    (dir, store, board)
}

fn texts(view: &Value) -> Vec<&str> {
    view["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|item| item["text"].as_str().unwrap())
        .collect()
}

#[test]
fn an_agent_creates_reads_and_edits_a_list() {
    let (_dir, mut store, board) = board();
    let created = call(
        &mut store,
        "todo.create",
        json!({ "board_id": board, "x": 10, "y": 20, "title": "Launch checklist", "items": ["Photograph linen", "Write copy"] }),
    )
    .unwrap();
    let todo = created["content_id"].as_str().unwrap().to_owned();

    let read = call(&mut store, "todo.read", json!({ "todo_id": todo })).unwrap();
    assert_eq!(read["title"], "Launch checklist");
    assert_eq!(texts(&read), ["Photograph linen", "Write copy"]);
    assert_eq!(
        (read["done"].as_u64(), read["total"].as_u64()),
        (Some(0), Some(2))
    );

    let added = call(
        &mut store,
        "todo.add",
        json!({ "todo_id": todo, "items": ["Ship", "Celebrate"] }),
    )
    .unwrap();
    assert_eq!(
        texts(&added),
        ["Photograph linen", "Write copy", "Ship", "Celebrate"]
    );

    let ship = added["items"][2]["id"].as_str().unwrap().to_owned();
    let ticked = call(
        &mut store,
        "todo.update",
        json!({ "todo_id": todo, "id": ship, "checked": true, "order": 0, "assignee": "Ana" }),
    )
    .unwrap();
    assert_eq!(
        texts(&ticked),
        ["Ship", "Photograph linen", "Write copy", "Celebrate"]
    );
    assert_eq!(ticked["items"][0]["checked"], true);
    assert!(ticked["items"][0]["checked_at"].as_i64().is_some());
    assert_eq!(ticked["items"][0]["assignee"], "Ana");
    assert_eq!(ticked["done"], 1);

    let cleared = call(
        &mut store,
        "todo.update",
        json!({ "todo_id": todo, "id": ship, "assignee": "", "text": "Ship it" }),
    )
    .unwrap();
    assert!(cleared["items"][0].get("assignee").is_none());
    assert_eq!(cleared["items"][0]["text"], "Ship it");

    let removed = call(
        &mut store,
        "todo.update",
        json!({ "todo_id": todo, "id": ship, "remove": true }),
    )
    .unwrap();
    assert_eq!(removed["total"], 3);
}

#[test]
fn add_after_an_item_and_a_bad_position_is_refused() {
    let (_dir, mut store, board) = board();
    let created = call(
        &mut store,
        "todo.create",
        json!({ "board_id": board, "x": 0, "y": 0, "title": "T", "items": ["a", "c"] }),
    )
    .unwrap();
    let todo = created["content_id"].as_str().unwrap().to_owned();
    let read = call(&mut store, "todo.read", json!({ "todo_id": todo })).unwrap();
    let a = read["items"][0]["id"].as_str().unwrap();
    let added = call(
        &mut store,
        "todo.add",
        json!({ "todo_id": todo, "items": ["b"], "after": a }),
    )
    .unwrap();
    assert_eq!(texts(&added), ["a", "b", "c"]);
    let id = added["items"][0]["id"].as_str().unwrap();
    assert!(
        call(
            &mut store,
            "todo.update",
            json!({ "todo_id": todo, "id": id, "order": 9 })
        )
        .is_err()
    );
    assert!(
        call(
            &mut store,
            "todo.update",
            json!({ "todo_id": todo, "id": "nope", "checked": true })
        )
        .is_err()
    );
    assert!(call(&mut store, "todo.read", json!({ "todo_id": "nope" })).is_err());
}

#[test]
fn board_read_shows_a_list_with_its_progress_and_tools() {
    let (_dir, mut store, board) = board();
    let created = call(
        &mut store,
        "todo.create",
        json!({ "board_id": board, "x": 0, "y": 0, "title": "Launch", "items": ["a", "b"] }),
    )
    .unwrap();
    let todo = created["content_id"].as_str().unwrap();
    let read = call(&mut store, "todo.read", json!({ "todo_id": todo })).unwrap();
    let a = read["items"][0]["id"].as_str().unwrap();
    call(
        &mut store,
        "todo.update",
        json!({ "todo_id": todo, "id": a, "checked": true }),
    )
    .unwrap();
    let view = call(&mut store, "board.read", json!({ "board_id": board })).unwrap();
    let node = view["nodes"]
        .as_array()
        .unwrap()
        .iter()
        .find(|n| n["kind"] == "todo")
        .unwrap();
    assert_eq!(node["text"], "Launch (1 of 2 done)");
    assert_eq!(
        view["kind_tools"]["todo"],
        json!(["todo.read", "todo.add", "todo.update", "todo.create"])
    );
}

#[test]
fn the_in_app_agent_has_the_todo_tools_and_a_list_is_found_by_its_items() {
    for tool in ["todo.read", "todo.add", "todo.update", "todo.create"] {
        assert!(AGENT_TOOLS.contains(&tool), "{tool}");
    }
    let (_dir, mut store, board) = board();
    call(&mut store, "todo.create", json!({ "board_id": board, "x": 0, "y": 0, "title": "Launch", "items": ["Photograph linen"] })).unwrap();
    let found = call(&mut store, "knowledge.search", json!({ "query": "linen" })).unwrap();
    assert!(found.to_string().contains("Launch"), "{found}");
}
