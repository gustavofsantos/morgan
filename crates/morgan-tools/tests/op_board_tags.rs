//! `tag.apply`, `tag.remove` and `tags.of` on a board that lives on the op log (#177).

use morgan_core::Store;
use morgan_core::board_log::OpInput;
use morgan_tools::{Actor, Caller, Registry};
use serde_json::json;

#[test]
fn tag_tools_work_on_an_op_log_board() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = Store::open(&dir.path().join("morgan.sqlite3")).unwrap();
    let board = "0198c1a2-0000-7000-8000-000000000b01".to_owned();
    let create = OpInput {
        record_id: board.clone(),
        record_type: "board".into(),
        set: json!({ "type": "board", "title": "Summer sale launch" })
            .as_object()
            .unwrap()
            .clone(),
    };
    store
        .write_board_ops(&board, "0198c1a2-0000-7000-8000-000000000b02", &[create])
        .unwrap();
    let registry = Registry::standard();
    let caller = Caller::new(Actor::claude_code());
    let call = |store: &mut Store, name: &str, args| registry.call(store, &caller, name, args);

    call(
        &mut store,
        "tag.apply",
        json!({ "target_id": board, "path": "launch/summer", "create": true }),
    )
    .unwrap();
    let tags = call(&mut store, "tags.of", json!({ "target_id": board })).unwrap();
    assert_eq!(tags["tags"][0]["path"], "launch/summer");
    let tagged = call(&mut store, "tags.items", json!({ "path": "launch" })).unwrap();
    assert_eq!(tagged["items"][0]["title"], "Summer sale launch");

    call(
        &mut store,
        "tag.remove",
        json!({ "target_id": board, "path": "launch/summer" }),
    )
    .unwrap();
    let tags = call(&mut store, "tags.of", json!({ "target_id": board })).unwrap();
    assert_eq!(tags["tags"], json!([]));
    let records = store.open_board_records(&board, None).unwrap().records;
    assert_eq!(records[&board]["tag_ids"], json!([]));
}
