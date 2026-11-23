//! Agents cannot use or read a terminal (#180, #182): `board.read` shows a terminal node's kind,
//! position and size, never its row, title, folder or screen, and the item tools cannot create one.

use morgan_core::Store;
use morgan_core::board_log::OpInput;
use morgan_core::terminals::NewTerminal;
use morgan_tools::{Actor, Caller, Registry};
use serde_json::json;

const FOLDER: &str = "/home/jun/code/storefront";

/// Jun's terminal in `~/code/storefront` on the Checkout redesign board.
fn board_with_terminal() -> (tempfile::TempDir, Store, String, String) {
    let dir = tempfile::tempdir().unwrap();
    let mut store = Store::open(&dir.path().join("morgan.sqlite3")).unwrap();
    let board = store.create_op_board("Checkout redesign").unwrap();
    let terminal = store
        .create_terminal(&NewTerminal {
            folder: FOLDER.into(),
            shell: "/bin/zsh".into(),
            cols: 80,
            rows: 24,
        })
        .unwrap();
    let node = json!({ "type": "node", "kind": "terminal", "content_id": terminal.id, "x": 40, "y": 80, "w": 656, "h": 424, "mode": "minimized", "z": "b0" });
    store
        .write_board_ops(
            &board,
            "0198c1a2-0000-7000-8000-0000000000cb",
            &[OpInput {
                record_id: "0198c1a2-0000-7000-8000-0000000000ca".to_owned(),
                record_type: "node".to_owned(),
                set: node.as_object().unwrap().clone(),
            }],
        )
        .unwrap();
    (dir, store, board, terminal.id)
}

#[test]
fn board_read_shows_a_terminal_by_kind_position_and_size_only() {
    let (_dir, mut store, board, terminal) = board_with_terminal();
    let read = Registry::standard()
        .call(
            &mut store,
            &Caller::new(Actor::claude_code()),
            "board.read",
            json!({ "board_id": board }),
        )
        .unwrap();
    let node = &read["nodes"][0];
    assert_eq!(node["kind"], "terminal");
    assert_eq!(
        (node["x"].as_f64(), node["y"].as_f64()),
        (Some(40.0), Some(80.0))
    );
    assert_eq!(
        (node["w"].as_f64(), node["h"].as_f64()),
        (Some(656.0), Some(424.0))
    );
    assert_eq!(node["text"], "");
    assert!(node.get("content_id").is_none());
    let text = read.to_string();
    for hidden in [terminal.as_str(), FOLDER, "storefront"] {
        assert!(!text.contains(hidden), "board.read shows {hidden}");
    }
    assert!(read["kind_tools"].get("terminal").is_none());
}

#[test]
fn an_agent_cannot_create_a_terminal() {
    let (_dir, mut store, board, _) = board_with_terminal();
    let created = Registry::standard().call(
        &mut store,
        &Caller::new(Actor::claude_code()),
        "board.items.create",
        json!({ "board_id": board, "items": [{ "type": "node", "kind": "terminal", "x": 0, "y": 0 }] }),
    );
    assert!(created.is_err());
}
