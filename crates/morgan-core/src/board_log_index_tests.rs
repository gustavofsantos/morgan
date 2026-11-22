//! Board op log with the shared change sequence, polling, placements and index rebuilds.

use serde_json::{Value, json};

use crate::Store;
use crate::board::{Board, NodeKind, OpenedBoard};
use crate::board_log::OpInput;

const OP_BOARD: &str = "0198c1a2-0000-7000-8000-000000000002";

fn open_store(dir: &tempfile::TempDir) -> Store {
    Store::open(&dir.path().join("s.sqlite3")).unwrap()
}

fn batch() -> String {
    uuid::Uuid::now_v7().to_string()
}

fn record(id: &str, record_type: &str, set: Value) -> OpInput {
    OpInput {
        record_id: id.to_owned(),
        record_type: record_type.to_owned(),
        set: set.as_object().unwrap().clone(),
    }
}

fn node(id: &str, kind: &str, content_id: &str, extra: Value) -> OpInput {
    let mut set = json!({ "type": "node", "kind": kind, "content_id": content_id, "x": 0, "y": 0, "w": 1, "h": 1, "mode": "minimized", "z": "a0" });
    if let Value::Object(extra) = extra {
        set.as_object_mut().unwrap().extend(extra);
    }
    record(id, "node", set)
}

/// A saved Automerge document, returned with its content id.
fn save_doc(store: &mut Store, title: &str) -> String {
    let mut opened = OpenedBoard {
        board: Board::create("Summer sale launch").unwrap(),
        contents: Default::default(),
    };
    let (_, content_id) = opened.create_node(NodeKind::Doc, title, 0.0, 0.0).unwrap();
    store.save(&mut opened).unwrap();
    content_id
}

/// The placements of the op-log board, ordered by node id.
fn placements(store: &mut Store) -> Vec<(String, String, String)> {
    store.catch_up_index().unwrap();
    let mut statement = store
        .conn
        .prepare("SELECT content_id, board_id, node_id FROM placements WHERE board_id = ?1 ORDER BY node_id")
        .unwrap();
    statement
        .query_map([OP_BOARD], |row| {
            Ok((row.get(0)?, row.get(1)?, row.get(2)?))
        })
        .unwrap()
        .map(Result::unwrap)
        .collect()
}

#[test]
fn doc_changes_and_board_ops_share_one_increasing_sequence() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let mut seqs = Vec::new();
    for round in 0..3 {
        let mut opened = OpenedBoard {
            board: Board::create(&format!("Board {round}")).unwrap(),
            contents: Default::default(),
        };
        store.save(&mut opened).unwrap();
        let range = store
            .write_board_ops(
                OP_BOARD,
                &batch(),
                &[record(
                    "a",
                    "shape",
                    json!({ "type": "shape", "x": round, "y": 0, "w": 1, "h": 1 }),
                )],
            )
            .unwrap();
        seqs.push(range.seq_first);
        assert_eq!(store.latest_change_seq().unwrap(), range.seq_last);
    }
    assert!(seqs.windows(2).all(|pair| pair[0] < pair[1]));
    let doc_seqs: Vec<i64> = store
        .conn
        .prepare("SELECT seq FROM doc_changes ORDER BY seq")
        .unwrap()
        .query_map([], |row| row.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    assert!(
        doc_seqs.iter().all(|seq| !seqs.contains(seq)),
        "no seq is used twice"
    );
    let mut all: Vec<i64> = doc_seqs.iter().chain(seqs.iter()).copied().collect();
    all.sort_unstable();
    assert!(all.windows(2).all(|pair| pair[0] < pair[1]));
}

#[test]
fn a_seq_is_never_reused_after_doc_changes_rows_are_deleted() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let mut opened = OpenedBoard {
        board: Board::create("Summer sale launch").unwrap(),
        contents: Default::default(),
    };
    store.save(&mut opened).unwrap();
    let before = store.latest_change_seq().unwrap();
    // Compaction deletes rows; the counter must still move past them.
    store.conn.execute("DELETE FROM doc_changes", []).unwrap();
    let range = store
        .write_board_ops(
            OP_BOARD,
            &batch(),
            &[record("a", "shape", json!({ "type": "shape" }))],
        )
        .unwrap();
    assert!(range.seq_first > before);
}

#[test]
fn the_poll_returns_ops_after_the_cursor_under_one_cursor() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let mut opened = OpenedBoard {
        board: Board::create("Canvas").unwrap(),
        contents: Default::default(),
    };
    let board_id = opened.board.id().to_owned();
    let first = store
        .write_board_ops(
            &board_id,
            &batch(),
            &[record("a", "shape", json!({ "type": "shape", "x": 1 }))],
        )
        .unwrap();
    let polled = store.poll_board_changes(&mut opened, 0).unwrap();
    assert_eq!(polled.cursor, first.seq_last);
    assert_eq!(polled.ops.len(), 1);
    assert_eq!(polled.ops[0].record_id, "a");
    assert!(polled.docs.is_empty());

    store
        .write_board_ops(
            &board_id,
            &batch(),
            &[record("a", "shape", json!({ "x": 2 }))],
        )
        .unwrap();
    let again = store
        .poll_board_changes(&mut opened, polled.cursor)
        .unwrap();
    assert_eq!(again.ops.len(), 1);
    assert_eq!(again.ops[0].set["x"], json!(2));
    let idle = store.poll_board_changes(&mut opened, again.cursor).unwrap();
    assert!(idle.ops.is_empty());
    assert_eq!(idle.cursor, again.cursor);
}

#[test]
fn placements_come_from_active_known_node_records() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let brief = save_doc(&mut store, "Brief");
    let poster = save_doc(&mut store, "Poster");
    store
        .write_board_ops(
            OP_BOARD,
            &batch(),
            &[
                node("doc", "doc", &brief, json!({})),
                node("pin", "postit", &poster, json!({})),
                node("gone", "doc", &brief, json!({ "archived_at": 5 })),
                node("odd", "video", &brief, json!({})),
                node("chat", "session", "sess-1", json!({})),
            ],
        )
        .unwrap();
    let rows = placements(&mut store);
    let expected = vec![
        ("sess-1".to_owned(), OP_BOARD.to_owned(), "chat".to_owned()),
        (brief.clone(), OP_BOARD.to_owned(), "doc".to_owned()),
        (poster.clone(), OP_BOARD.to_owned(), "pin".to_owned()),
    ];
    assert_eq!(rows, expected);
    let on_op_board = store
        .placements_of(&brief)
        .unwrap()
        .into_iter()
        .filter(|placement| placement.board_id == OP_BOARD)
        .count();
    assert_eq!(on_op_board, 1);
}

#[test]
fn placements_follow_a_later_move_and_archive() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let brief = save_doc(&mut store, "Brief");
    store
        .write_board_ops(OP_BOARD, &batch(), &[node("doc", "doc", &brief, json!({}))])
        .unwrap();
    assert_eq!(placements(&mut store).len(), 1);
    store
        .write_board_ops(
            OP_BOARD,
            &batch(),
            &[record("doc", "node", json!({ "archived_at": 9 }))],
        )
        .unwrap();
    assert!(placements(&mut store).is_empty());
}

#[test]
fn a_full_index_rebuild_gives_the_same_placements() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let brief = save_doc(&mut store, "Brief");
    store
        .write_board_ops(OP_BOARD, &batch(), &[node("doc", "doc", &brief, json!({}))])
        .unwrap();
    let mut incremental = OpenedBoard {
        board: Board::create("Other").unwrap(),
        contents: Default::default(),
    };
    store.save(&mut incremental).unwrap();
    store
        .write_board_ops(
            OP_BOARD,
            &batch(),
            &[node("again", "doc", &brief, json!({}))],
        )
        .unwrap();
    let before = placements(&mut store);
    store.rebuild_index().unwrap();
    assert_eq!(placements(&mut store), before);
    assert_eq!(before.len(), 2);
}
