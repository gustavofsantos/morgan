//! Board op log: writes, last-writer-wins, inverses, snapshots, as-of-seq reads and refusals.

use serde_json::{Map, Value, json};

use crate::Store;
use crate::board::{Board, NodeKind, OpenedBoard};
use crate::board_log::{OpInput, resolve::State};

const BOARD: &str = "0198c1a2-0000-7000-8000-000000000001";

fn open_store(dir: &tempfile::TempDir) -> Store {
    Store::open(&dir.path().join("s.sqlite3")).unwrap()
}

fn fields(value: Value) -> Map<String, Value> {
    value.as_object().unwrap().clone()
}

/// A shape op: `type` is set on the first op, so the same helper creates and updates.
fn shape(id: &str, set: Value) -> OpInput {
    OpInput {
        record_id: id.to_owned(),
        record_type: "shape".to_owned(),
        set: fields(set),
    }
}

fn create_shape(id: &str) -> OpInput {
    shape(
        id,
        json!({ "type": "shape", "x": 0, "y": 0, "w": 10, "h": 10 }),
    )
}

fn batch() -> String {
    uuid::Uuid::now_v7().to_string()
}

fn write(store: &mut Store, ops: &[OpInput]) -> crate::board_log::SeqRange {
    store.write_board_ops(BOARD, &batch(), ops).unwrap()
}

/// Every op of the test board after `from`, as polling sees them.
fn poll_ops(store: &Store, from: i64) -> Vec<crate::board_log::BoardOp> {
    crate::board_log::read::ops_between(&store.conn, BOARD, from, i64::MAX).unwrap()
}

fn state(store: &Store, at: Option<i64>, snapshots: bool) -> State {
    store.board_state(BOARD, at, snapshots).unwrap()
}

#[test]
fn last_writer_wins_per_field_and_null_unsets() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    write(&mut store, &[create_shape("a")]);
    write(&mut store, &[shape("a", json!({ "x": 5 }))]);
    write(&mut store, &[shape("a", json!({ "x": 7, "y": null }))]);
    let records = state(&store, None, true);
    assert_eq!(records["a"]["x"], json!(7));
    assert_eq!(
        records["a"]["w"],
        json!(10),
        "untouched field keeps its value"
    );
    assert!(!records["a"].contains_key("y"), "null unsets the field");
}

#[test]
fn prev_is_the_replaced_value_and_inverse_restores_state() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let created = write(&mut store, &[create_shape("a")]);
    let before = state(&store, None, true);
    write(&mut store, &[shape("a", json!({ "x": 42, "y": 3 }))]);
    let moved = poll_ops(&store, created.seq_last);
    assert_eq!(moved.len(), 1);
    assert_eq!(moved[0].prev["x"], json!(0));
    assert_eq!(moved[0].prev["y"], json!(0));
    // Applying prev as the next op undoes the move exactly.
    let inverse = OpInput {
        record_id: "a".to_owned(),
        record_type: "shape".to_owned(),
        set: moved[0].prev.clone(),
    };
    write(&mut store, &[inverse]);
    assert_eq!(state(&store, None, true)["a"], before["a"]);
}

#[test]
fn prev_is_null_for_a_new_field_and_for_the_creating_op() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let created = write(&mut store, &[create_shape("a")]);
    let ops = poll_ops(&store, 0);
    assert_eq!(ops[0].prev["type"], Value::Null);
    assert_eq!(created.seq_first, ops[0].seq);
    write(&mut store, &[shape("a", json!({ "rotation": 1.5 }))]);
    assert_eq!(
        poll_ops(&store, created.seq_last)[0].prev["rotation"],
        Value::Null
    );
}

#[test]
fn a_batch_is_one_transaction_with_consecutive_seqs_and_in_batch_prev() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let range = write(
        &mut store,
        &[
            create_shape("a"),
            shape("a", json!({ "x": 1 })),
            shape("a", json!({ "x": 2 })),
        ],
    );
    assert_eq!(range.seq_last - range.seq_first, 2);
    let ops = poll_ops(&store, 0);
    assert_eq!(ops.len(), 3);
    assert_eq!(
        ops[1].prev["x"],
        json!(0),
        "second op sees the first op's value"
    );
    assert_eq!(ops[2].prev["x"], json!(1));
    assert!(ops.iter().all(|op| op.batch_id == ops[0].batch_id));
}

#[test]
fn a_snapshot_is_written_every_500_ops_and_no_op_is_deleted() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let ops: Vec<OpInput> = (0..1250)
        .map(|n| shape(&format!("s{n}"), json!({ "type": "shape", "x": n })))
        .collect();
    write(&mut store, &ops);
    let snapshots: Vec<i64> = store
        .conn
        .prepare("SELECT seq FROM board_snapshots ORDER BY seq")
        .unwrap()
        .query_map([], |row| row.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    assert_eq!(snapshots.len(), 2);
    assert_eq!(snapshots[0], poll_ops(&store, 0)[499].seq);
    assert_eq!(snapshots[1], poll_ops(&store, 0)[999].seq);
    assert_eq!(poll_ops(&store, 0).len(), 1250);
}

#[test]
fn snapshot_plus_tail_equals_full_replay_at_every_seq() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    for round in 0..7 {
        let ops: Vec<OpInput> = (0..200)
            .map(|n| {
                let id = format!("r{}", (round * 37 + n) % 150);
                if round == 0 {
                    create_shape(&id)
                } else {
                    shape(&id, json!({ "x": round * 1000 + n }))
                }
            })
            .collect();
        write(&mut store, &ops);
    }
    let latest = store.latest_change_seq().unwrap();
    assert_eq!(state(&store, None, true), state(&store, None, false));
    for at in [1, 499, 500, 501, 999, 1000, 1400, latest] {
        assert_eq!(
            state(&store, Some(at), true),
            state(&store, Some(at), false),
            "as of seq {at}"
        );
    }
}

#[test]
fn as_of_seq_reads_the_board_at_a_past_point() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let first = write(&mut store, &[create_shape("a")]);
    let second = write(&mut store, &[shape("a", json!({ "x": 9 }))]);
    assert_eq!(
        state(&store, Some(first.seq_last), true)["a"]["x"],
        json!(0)
    );
    assert_eq!(
        state(&store, Some(second.seq_last), true)["a"]["x"],
        json!(9)
    );
    assert!(state(&store, Some(0), true).is_empty());
}

#[test]
fn unknown_record_types_and_fields_are_skipped_on_read() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    write(&mut store, &[create_shape("a")]);
    // A newer build wrote these; this build must read past them.
    store
        .conn
        .execute(
            "INSERT INTO board_ops (seq, board_id, record_id, record_type, \"set\", prev, batch_id, actor, message, ts)
             VALUES (900000, ?1, 'w', 'sticker', '{\"type\":\"sticker\",\"x\":1}', '{}', ?2, 'x', NULL, 0),
                    (900001, ?1, 'a', 'shape', '{\"x\":77,\"fill\":\"red\"}', '{}', ?2, 'x', NULL, 0)",
            rusqlite::params![BOARD, batch()],
        )
        .unwrap();
    let records = state(&store, None, false);
    assert!(!records.contains_key("w"));
    assert_eq!(records["a"]["x"], json!(77));
    assert!(!records["a"].contains_key("fill"));
}

#[test]
fn writes_refuse_unknown_types_fields_and_bad_shapes() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let refused = |store: &mut Store, ops: Vec<OpInput>| {
        store.write_board_ops(BOARD, &batch(), &ops).is_err()
    };
    let unknown_type = OpInput {
        record_id: "a".into(),
        record_type: "sticker".into(),
        set: fields(json!({ "type": "sticker" })),
    };
    assert!(refused(&mut store, vec![unknown_type]));
    assert!(refused(
        &mut store,
        vec![shape("a", json!({ "type": "shape", "fill": "red" }))]
    ));
    assert!(
        refused(&mut store, vec![shape("a", json!({ "x": 1 }))]),
        "first op must set type"
    );
    assert!(refused(
        &mut store,
        vec![shape("a", json!({ "type": "text" }))]
    ));
    assert!(refused(&mut store, vec![shape("a", json!({}))]));
    assert!(refused(&mut store, vec![]));
    assert!(refused(&mut store, vec![create_shape("")]));
    let board_record = OpInput {
        record_id: "not-the-board".into(),
        record_type: "board".into(),
        set: fields(json!({ "type": "board", "title": "t" })),
    };
    assert!(refused(&mut store, vec![board_record]));
    assert!(
        store
            .write_board_ops(BOARD, "not-a-uuid", &[create_shape("a")])
            .is_err()
    );
    write(&mut store, &[create_shape("a")]);
    let other_type = OpInput {
        record_id: "a".into(),
        record_type: "frame".into(),
        set: fields(json!({ "type": "frame" })),
    };
    assert!(
        refused(&mut store, vec![other_type]),
        "a record keeps its type"
    );
    assert!(state(&store, None, false).contains_key("a"));
}

#[test]
fn a_failed_batch_leaves_nothing_behind() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let bad = shape("a", json!({ "x": 1, "nope": 2 }));
    assert!(
        store
            .write_board_ops(BOARD, &batch(), &[create_shape("a"), bad])
            .is_err()
    );
    assert!(state(&store, None, false).is_empty());
    assert_eq!(store.latest_change_seq().unwrap(), 0);
}

#[test]
fn an_automerge_board_has_no_op_log() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let mut opened = OpenedBoard {
        board: Board::create("Summer sale launch").unwrap(),
        contents: Default::default(),
    };
    opened
        .create_node(NodeKind::Doc, "Brief", 0.0, 0.0)
        .unwrap();
    store.save(&mut opened).unwrap();
    let board_id = opened.board.id().to_owned();
    let result = store.write_board_ops(&board_id, &batch(), &[create_shape("a")]);
    assert!(result.is_err());
}

#[test]
fn the_person_writes_without_attribution_and_an_agent_scope_is_recorded() {
    use crate::attribution::{Attribution, with_attribution};
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    write(&mut store, &[create_shape("a")]);
    with_attribution(
        Some(Attribution::process(crate::attribution::MCP_MESSAGE)),
        || {
            write(&mut store, &[shape("a", json!({ "x": 3 }))]);
        },
    );
    let ops = poll_ops(&store, 0);
    assert_eq!(ops[0].actor, "person");
    assert_eq!(ops[0].message, None);
    assert_eq!(ops[1].message.as_deref(), Some("mcp:claude-code"));
    assert_ne!(ops[1].actor, "person");
}

#[test]
fn open_board_records_returns_records_contents_and_a_cursor() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let mut opened = OpenedBoard {
        board: Board::create("Summer sale launch").unwrap(),
        contents: Default::default(),
    };
    let (_, content_id) = opened
        .create_node(NodeKind::Doc, "Brief", 0.0, 0.0)
        .unwrap();
    store.save(&mut opened).unwrap();
    let node = OpInput {
        record_id: "n1".into(),
        record_type: "node".into(),
        set: fields(
            json!({ "type": "node", "kind": "doc", "content_id": content_id, "x": 0, "y": 0, "w": 1, "h": 1, "mode": "minimized", "z": "a0" }),
        ),
    };
    let range = store.write_board_ops(BOARD, &batch(), &[node]).unwrap();
    let opened_records = store.open_board_records(BOARD, None).unwrap();
    assert_eq!(opened_records.cursor, range.seq_last);
    assert_eq!(
        opened_records.records["n1"]["content_id"],
        json!(content_id)
    );
    assert!(opened_records.contents.contains_key(&content_id));
    assert!(store.open_board_records("missing", None).is_err());
    let past = store.open_board_records(BOARD, Some(0)).unwrap();
    assert!(past.records.is_empty());
}
