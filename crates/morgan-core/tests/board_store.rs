//! Acceptance: a board is an Automerge doc stored as an update log in SQLite,
//! and it comes back unchanged when the store is opened again.

use automerge::{AutoCommit, ObjType, ROOT, ReadDoc, transaction::Transactable};
use morgan_core::{DocChanges, Store};
use morgan_core::board::{NodeKind, NodeMode};

fn temp_store_path() -> (tempfile::TempDir, std::path::PathBuf) {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("morgan.sqlite3");
    (dir, path)
}

#[test]
fn first_open_seeds_the_default_board_once() {
    let (_dir, path) = temp_store_path();

    let first = Store::open(&path).unwrap().open_default_board().unwrap();
    let seeded = first.board.nodes();
    assert_eq!(
        seeded.iter().map(|n| n.kind).collect::<Vec<_>>(),
        vec![NodeKind::Doc, NodeKind::PostIt],
        "a new store starts with one doc and one post-it"
    );

    let again = Store::open(&path).unwrap().open_default_board().unwrap();
    assert_eq!(again.board.id(), first.board.id(), "the default board keeps its id");
    assert_eq!(again.board.nodes(), seeded, "reopening never seeds twice");
}

#[test]
fn a_node_saved_by_one_store_is_read_back_by_another() {
    let (_dir, path) = temp_store_path();

    let added = {
        let mut store = Store::open(&path).unwrap();
        let mut opened = store.open_default_board().unwrap();
        let id = opened.add_node(NodeKind::PostIt, 400.0, -120.0);
        store.save(&mut opened).unwrap();
        id
    };

    let reopened = Store::open(&path).unwrap().open_default_board().unwrap();
    let node = reopened.board.nodes().into_iter().find(|n| n.id == added).expect("node survives reopen");
    assert_eq!((node.x, node.y, node.w, node.h), (400.0, -120.0, 180.0, 150.0));
    assert_eq!(node.mode, NodeMode::Minimized);
}

#[test]
fn every_seeded_node_has_its_content_doc() {
    let (_dir, path) = temp_store_path();
    let opened = Store::open(&path).unwrap().open_default_board().unwrap();

    for node in opened.board.nodes() {
        let content = opened.contents.get(&node.content_id).expect("content doc is loaded with the board");
        assert!(!content.title().is_empty(), "seeded content has a title");
    }
}

#[test]
fn a_new_node_gets_an_empty_content_doc_that_survives_reopen() {
    let (_dir, path) = temp_store_path();

    let content_id = {
        let mut store = Store::open(&path).unwrap();
        let mut opened = store.open_default_board().unwrap();
        let id = opened.add_node(NodeKind::Doc, 0.0, 0.0);
        store.save(&mut opened).unwrap();
        opened.board.nodes().into_iter().find(|n| n.id == id).unwrap().content_id
    };

    let reopened = Store::open(&path).unwrap().open_default_board().unwrap();
    assert!(reopened.contents.contains_key(&content_id));
}

#[test]
fn ids_are_time_ordered_uuid_v7() {
    let (_dir, path) = temp_store_path();
    let opened = Store::open(&path).unwrap().open_default_board().unwrap();
    let mut ids: Vec<String> = vec![opened.board.id().to_owned()];
    ids.extend(opened.board.nodes().into_iter().flat_map(|n| [n.id, n.content_id]));
    for id in &ids {
        assert_eq!(uuid::Uuid::parse_str(id).unwrap().get_version_num(), 7, "{id} is not v7");
    }
}

#[test]
fn replica_changes_are_atomic_incremental_and_retryable() {
    let (_dir, path) = temp_store_path();
    let mut store = Store::open(&path).unwrap();
    let mut opened = store.open_default_board().unwrap();
    let board_id = opened.board.id().to_owned();
    let mut replica = AutoCommit::load(&opened.board.tracked_mut().save_full()).unwrap();
    let heads = replica.get_heads();
    let nodes = replica.get(ROOT, "nodes").unwrap().unwrap().1;
    let node = replica.put_object(nodes, "new-node", ObjType::Map).unwrap();
    for (key, value) in [("kind", "doc"), ("content_id", "new-content"), ("mode", "minimized"), ("z", "z")] {
        let text = replica.put_object(&node, key, ObjType::Text).unwrap();
        replica.splice_text(&text, 0, 0, value).unwrap();
    }

    for (key, value) in [("x", 1.0), ("y", 2.0), ("w", 290.0), ("h", 230.0)] {
        replica.put(&node, key, value).unwrap();
    }
    let board_change = DocChanges { id: board_id.clone(), kind: "board".into(), bytes: replica.save_after(&heads) };

    assert!(store.apply_changes(&[DocChanges {
        id: board_id.clone(), kind: "board".into(), bytes: board_change.bytes.clone()
    }]).is_err());
    assert_eq!(store.open_board(&board_id).unwrap().board.nodes().len(), 2);

    let mut content = AutoCommit::new();
    let kind = content.put_object(ROOT, "kind", ObjType::Text).unwrap();
    content.splice_text(&kind, 0, 0, "doc").unwrap();
    let title = content.put_object(ROOT, "title", ObjType::Text).unwrap();
    content.splice_text(&title, 0, 0, "New document").unwrap();
    let content_change = DocChanges { id: "new-content".into(), kind: "doc".into(), bytes: content.save_after(&[]) };
    let mut invalid = board_change.bytes.clone();
    invalid.extend_from_slice(&[0x85, 0x6f]);
    assert!(store.apply_changes(&[
        DocChanges { id: "new-content".into(), kind: "doc".into(), bytes: content_change.bytes.clone() },
        DocChanges { id: board_id.clone(), kind: "board".into(), bytes: invalid },
    ]).is_err());
    let conn = rusqlite::Connection::open(&path).unwrap();
    let count: i64 = conn.query_row("SELECT count(*) FROM docs WHERE id = 'new-content'", [], |row| row.get(0)).unwrap();
    assert_eq!(count, 0, "invalid board changes roll back content registration");
    let changes = [board_change, content_change];
    store.apply_changes(&changes).unwrap();
    store.apply_changes(&changes).unwrap();
    let reopened = Store::open(&path).unwrap().open_board(&board_id).unwrap();
    assert!(reopened.board.nodes().iter().any(|node| node.id == "new-node"));
    assert_eq!(reopened.contents["new-content"].title(), "New document");
    let rows: i64 = conn.query_row("SELECT count(*) FROM doc_changes WHERE doc_id = ?1", ["new-content"], |row| row.get(0)).unwrap();
    assert_eq!(rows, 1, "retry does not append duplicate changes");
}

#[test]
fn accepts_javascript_save_since_for_new_content() {
    // @automerge/automerge saveSince(A.from({kind: 'doc', title: 'From JavaScript'}), [])
    let bytes = vec![
        133, 111, 74, 131, 132, 174, 35, 149, 1, 120, 0, 16, 70, 209, 161, 169, 47, 118, 138, 131, 235, 134, 63, 205, 117, 28, 114, 197,
        1, 1, 140, 177, 130, 216, 6, 0, 0, 10, 1, 4, 2, 6, 17, 8, 19, 10, 21, 14, 52, 2, 66, 4, 86, 4, 87, 18, 112, 2, 0, 2, 18, 0, 0, 2, 3, 1, 15, 2,
        0, 3, 2, 0, 0, 1, 14, 0, 0, 2, 123, 0, 3, 1, 124, 6, 13, 1, 126, 4, 107, 105, 110, 100, 5, 116, 105, 116, 108, 101, 0, 18, 2, 18, 2, 4, 18, 1,
        2, 0, 18, 22, 100, 111, 99, 70, 114, 111, 109, 32, 74, 97, 118, 97, 83, 99, 114, 105, 112, 116, 20, 0,
    ];
    let (_dir, path) = temp_store_path();
    let mut store = Store::open(&path).unwrap();
    store.apply_changes(&[DocChanges { id: "js-content".into(), kind: "doc".into(), bytes }]).unwrap();
    let conn = rusqlite::Connection::open(path).unwrap();
    let bytes: Vec<u8> = conn.query_row("SELECT bytes FROM doc_changes WHERE doc_id = 'js-content'", [], |row| row.get(0)).unwrap();
    let doc = AutoCommit::load(&bytes).unwrap();
    let title = doc.get(ROOT, "title").unwrap().unwrap().1;
    assert_eq!(doc.text(title).unwrap(), "From JavaScript");
}
