//! Moving Automerge boards onto the op log (#148): every node kind, archived nodes, labelled
//! connections, sizes per mode, a compacted board, idempotence, and readers never see half.

use automerge::{ObjType, ROOT, ReadDoc, transaction::Transactable};
use serde_json::json;

use crate::board::{NodeKind, OpenedBoard, map_at};
use crate::board_log::migrate::migrate_board_in;
use crate::{Error, Store};

const SESSION_ID: &str = "0198c1a2-0000-7000-8000-0000000000aa";

fn open_store(dir: &tempfile::TempDir) -> Store {
    Store::open(&dir.path().join("s.sqlite3")).unwrap()
}

/// The ids of the sample board's entries.
struct Sample {
    board_id: String,
    doc_node: String,
    doc_content: String,
    postit_node: String,
    session_node: String,
    unknown_node: String,
    archived_node: String,
    labelled: String,
    unlabelled: String,
    archived_connection: String,
    tag_id: String,
}

/// Puts a node map straight into the board doc, as a newer or older peer might have written it.
fn put_raw_node(opened: &mut OpenedBoard, kind: &str, content_id: &str, z: &str) -> String {
    let id = crate::board::new_id();
    let doc = opened.board.tracked.doc_mut();
    let nodes = map_at(doc, &ROOT, "nodes").unwrap();
    let node = doc.put_object(&nodes, id.as_str(), ObjType::Map).unwrap();
    doc.put(&node, "kind", kind).unwrap();
    doc.put(&node, "content_id", content_id).unwrap();
    for (key, value) in [("x", 400.0), ("y", 80.0), ("w", 148.0), ("h", 136.0)] {
        doc.put(&node, key, value).unwrap();
    }
    doc.put(&node, "mode", "minimized").unwrap();
    doc.put(&node, "z", z).unwrap();
    doc.put(&node, "created_at", 1_700_000_000_000_i64).unwrap();
    // A field this build of the op log does not know stays in the Automerge bytes only.
    doc.put(&node, "glow", true).unwrap();
    id
}

/// Gives a node custom sizes per mode, as the UI writes them on resize.
fn put_sizes(opened: &mut OpenedBoard, node_id: &str) {
    let doc = opened.board.tracked.doc_mut();
    let nodes = map_at(doc, &ROOT, "nodes").unwrap();
    let node = map_at(doc, &nodes, node_id).unwrap();
    doc.put(&node, "mode", "expanded").unwrap();
    for (key, (w, h)) in [
        ("minimized_size", (320.0, 240.0)),
        ("expanded_size", (800.0, 640.0)),
    ] {
        let size = doc.put_object(&node, key, ObjType::Map).unwrap();
        doc.put(&size, "w", w).unwrap();
        doc.put(&size, "h", h).unwrap();
    }
    doc.put(&node, "w", 800.0).unwrap();
    doc.put(&node, "h", 640.0).unwrap();
}

/// Archives an entry of `nodes` or `connections` with a float time, as the UI does.
fn archive_raw(opened: &mut OpenedBoard, collection: &str, id: &str) {
    let doc = opened.board.tracked.doc_mut();
    let map = map_at(doc, &ROOT, collection).unwrap();
    let entry = map_at(doc, &map, id).unwrap();
    doc.put(&entry, "archived_at", 1_700_000_123_456.0).unwrap();
}

/// "Summer sale launch": a document, a post-it, a session, a node of a kind this build does not
/// know, an archived post-it, two connections (one labelled) and one archived, pinned, tagged.
fn sample(store: &mut Store) -> Sample {
    let mut opened = store.create_board("Summer sale launch").unwrap();
    let board_id = opened.board.id().to_owned();
    let (doc_node, doc_content) = opened
        .create_node(NodeKind::Doc, "Launch plan", 0.0, 0.0)
        .unwrap();
    let (postit_node, _) = opened
        .create_node(NodeKind::PostIt, "Ask Maya about the banner", 340.0, 40.0)
        .unwrap();
    let (archived_node, _) = opened
        .create_node(NodeKind::PostIt, "Old idea", 600.0, 40.0)
        .unwrap();
    let session_node = put_raw_node(&mut opened, "session", SESSION_ID, "a5");
    let unknown_node = put_raw_node(&mut opened, "embed", "https://lumen.example", "a6");
    put_sizes(&mut opened, &doc_node);
    let labelled = opened
        .board
        .add_connection(&doc_node, &postit_node, Some("owner"))
        .unwrap();
    let unlabelled = opened
        .board
        .add_connection(&postit_node, &session_node, None)
        .unwrap();
    let archived_connection = opened
        .board
        .add_connection(&doc_node, &session_node, Some("old"))
        .unwrap();
    archive_raw(&mut opened, "nodes", &archived_node);
    archive_raw(&mut opened, "connections", &archived_connection);
    store.save(&mut opened).unwrap();
    store
        .edit_board(&board_id, |board| board.set_pinned(true))
        .unwrap();
    let tag_id = store
        .apply_tag_at_path(&board_id, "launch/summer", true)
        .unwrap();
    Sample {
        board_id,
        doc_node,
        doc_content,
        postit_node,
        session_node,
        unknown_node,
        archived_node,
        labelled,
        unlabelled,
        archived_connection,
        tag_id,
    }
}

fn op_count(store: &Store, board_id: &str) -> i64 {
    store
        .conn
        .query_row(
            "SELECT COUNT(*) FROM board_ops WHERE board_id = ?1",
            [board_id],
            |row| row.get(0),
        )
        .unwrap()
}

/// The sample, migrated, and its records.
fn migrated() -> (Sample, crate::board_log::resolve::State) {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let s = sample(&mut store);
    assert!(store.migrate_board(&s.board_id).unwrap());
    let records = store.open_board_records(&s.board_id, None).unwrap().records;
    (s, records)
}

#[test]
fn the_board_record_keeps_title_pin_and_tags() {
    let (s, records) = migrated();
    let board = &records[&s.board_id];
    assert_eq!(board["type"], json!("board"));
    assert_eq!(board["title"], json!("Summer sale launch"));
    assert_eq!(board["pinned"], json!(true));
    assert_eq!(board["tag_ids"], json!([s.tag_id]));
    assert!(!board.contains_key("archived_at"));
    assert_eq!(records.len(), 1 + 5 + 3);
}

#[test]
fn every_node_kind_becomes_a_node_record_with_its_id() {
    let (s, records) = migrated();
    for (id, kind) in [
        (&s.doc_node, "doc"),
        (&s.postit_node, "postit"),
        (&s.session_node, "session"),
        (&s.unknown_node, "embed"),
        (&s.archived_node, "postit"),
    ] {
        assert_eq!(records[id]["type"], json!("node"), "{kind} node");
        assert_eq!(records[id]["kind"], json!(kind));
    }
    let doc = &records[&s.doc_node];
    assert_eq!(doc["content_id"], json!(s.doc_content));
    assert_eq!(
        (doc["x"].as_f64(), doc["y"].as_f64()),
        (Some(0.0), Some(0.0))
    );
    assert!(doc["z"].is_string());
    assert!(doc["created_at"].is_i64());
    assert_eq!(records[&s.session_node]["content_id"], json!(SESSION_ID));
    assert!(
        !records[&s.unknown_node].contains_key("glow"),
        "unknown fields stay in the Automerge bytes"
    );
    assert_eq!(
        records[&s.archived_node]["archived_at"],
        json!(1_700_000_123_456_i64),
        "archived nodes are kept, with their time as integer ms"
    );
}

#[test]
fn connections_become_connectors_bound_by_id_with_their_label() {
    let (s, records) = migrated();
    assert_eq!(records[&s.labelled]["type"], json!("connector"));
    assert_eq!(records[&s.labelled]["from"], json!({ "id": s.doc_node }));
    assert_eq!(records[&s.labelled]["to"], json!({ "id": s.postit_node }));
    assert_eq!(records[&s.labelled]["label"], json!("owner"));
    assert!(!records[&s.unlabelled].contains_key("label"));
    assert!(!records[&s.labelled].contains_key("from_node"));
    assert!(records[&s.archived_connection]["archived_at"].is_i64());
}

#[test]
fn custom_sizes_per_mode_are_kept() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let s = sample(&mut store);
    store.migrate_board(&s.board_id).unwrap();
    let records = store.open_board_records(&s.board_id, None).unwrap().records;
    let doc = &records[&s.doc_node];
    assert_eq!(doc["mode"], json!("expanded"));
    assert_eq!(doc["minimized_size"], json!({ "w": 320.0, "h": 240.0 }));
    assert_eq!(doc["expanded_size"], json!({ "w": 800.0, "h": 640.0 }));
    assert_eq!(
        (doc["w"].as_f64(), doc["h"].as_f64()),
        (Some(800.0), Some(640.0))
    );
}

#[test]
fn the_import_is_one_batch_attributed_to_import_and_the_automerge_bytes_stay() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let s = sample(&mut store);
    let rows_before: i64 = store
        .conn
        .query_row(
            "SELECT COUNT(*) FROM doc_changes WHERE doc_id = ?1",
            [&s.board_id],
            |row| row.get(0),
        )
        .unwrap();
    store.migrate_board(&s.board_id).unwrap();
    let (batches, messages, actors): (i64, String, String) = store
        .conn
        .query_row(
            "SELECT COUNT(DISTINCT batch_id), GROUP_CONCAT(DISTINCT message),
                    GROUP_CONCAT(DISTINCT actor)
             FROM board_ops WHERE board_id = ?1",
            [&s.board_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .unwrap();
    assert_eq!(
        (batches, messages.as_str(), actors.as_str()),
        (1, "import", "import")
    );
    let (kind, rows_after): (String, i64) = store
        .conn
        .query_row(
            "SELECT kind, (SELECT COUNT(*) FROM doc_changes WHERE doc_id = ?1)
             FROM docs WHERE id = ?1",
            [&s.board_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .unwrap();
    assert_eq!((kind.as_str(), rows_after), ("board", rows_before));
}

#[test]
fn running_it_twice_does_nothing() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let s = sample(&mut store);
    let other = store.create_board("Returns").unwrap().board.id().to_owned();
    assert_eq!(store.migrate_all_boards().unwrap(), 2);
    let ops = op_count(&store, &s.board_id);
    assert!(!store.migrate_board(&s.board_id).unwrap());
    assert_eq!(store.migrate_all_boards().unwrap(), 0);
    assert_eq!(op_count(&store, &s.board_id), ops);
    assert_eq!(
        op_count(&store, &other),
        1,
        "an empty board is its board record"
    );
}

#[test]
fn a_migrated_board_takes_op_log_writes_and_refuses_automerge_ones() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let s = sample(&mut store);
    let mut opened = store.open_board(&s.board_id).unwrap();
    store.migrate_board(&s.board_id).unwrap();
    let moved = crate::board_log::OpInput {
        record_id: s.postit_node.clone(),
        record_type: "node".into(),
        set: json!({ "x": 12 }).as_object().unwrap().clone(),
    };
    store
        .write_board_ops(&s.board_id, &crate::board::new_id(), &[moved])
        .unwrap();
    opened.board.move_node(&s.postit_node, 1.0, 1.0).unwrap();
    let refused = store.save(&mut opened);
    assert!(
        matches!(&refused, Err(Error::InvalidBoardEdit(reason)) if reason.contains("op log")),
        "{refused:?}"
    );
    let refused = store.edit_board(&s.board_id, |board| board.set_title("Renamed"));
    assert!(refused.is_err());
}

#[test]
fn a_compacted_board_migrates_from_its_snapshot() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let mut opened = store.create_board("Summer sale launch").unwrap();
    let board_id = opened.board.id().to_owned();
    let (node, _) = opened
        .create_node(NodeKind::PostIt, "Banner copy", 0.0, 0.0)
        .unwrap();
    store.save(&mut opened).unwrap();
    for x in 1..=crate::COMPACTION_THRESHOLD {
        opened.board.move_node(&node, x as f64, 0.0).unwrap();
        store.save(&mut opened).unwrap();
    }
    let compacted: Option<i64> = store
        .conn
        .query_row(
            "SELECT compacted_at FROM docs WHERE id = ?1",
            [&board_id],
            |row| row.get(0),
        )
        .unwrap();
    assert!(compacted.is_some(), "the fixture compacted the board");
    store.migrate_board(&board_id).unwrap();
    let records = store.open_board_records(&board_id, None).unwrap().records;
    assert_eq!(
        records[&node]["x"].as_f64(),
        Some(crate::COMPACTION_THRESHOLD as f64)
    );
}

#[test]
fn a_reader_sees_the_old_board_or_the_whole_migration_never_half() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let s = sample(&mut store);
    let reader = open_store(&dir);
    let tx = store
        .conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .unwrap();
    assert!(migrate_board_in(&tx, &s.board_id).unwrap());
    // Uncommitted: the other process still reads the Automerge board, and no record at all.
    assert!(reader.open_board(&s.board_id).is_ok());
    assert!(matches!(
        reader.open_board_records(&s.board_id, None),
        Err(Error::DocMissing(_))
    ));
    assert_eq!(op_count(&reader, &s.board_id), 0);
    tx.commit().unwrap();
    let records = reader
        .open_board_records(&s.board_id, None)
        .unwrap()
        .records;
    assert_eq!(records.len(), 9);
}

#[test]
fn a_failed_migration_writes_nothing() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let s = sample(&mut store);
    // A connection that reuses a node's id cannot become a record of another type: the import
    // fails on its last op, and the ops before it must not stay.
    let mut opened = store.open_board(&s.board_id).unwrap();
    {
        let doc = opened.board.tracked.doc_mut();
        let connections = map_at(doc, &ROOT, "connections").unwrap();
        let entry = doc
            .put_object(&connections, s.doc_node.as_str(), ObjType::Map)
            .unwrap();
        doc.put(&entry, "from_node", s.postit_node.as_str())
            .unwrap();
    }
    store.save(&mut opened).unwrap();
    assert!(store.migrate_board(&s.board_id).is_err());
    assert_eq!(op_count(&store, &s.board_id), 0);
    assert!(
        store.open_board(&s.board_id).is_ok(),
        "still an Automerge board"
    );
}

#[test]
fn a_missing_board_is_reported() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    assert!(matches!(
        store.migrate_board("0198c1a2-0000-7000-8000-00000000ffff"),
        Err(Error::DocMissing(_))
    ));
    let opened = store.create_board("Returns").unwrap();
    let doc_id = {
        let mut opened = opened;
        let (_, content) = opened
            .create_node(NodeKind::Doc, "Notes", 0.0, 0.0)
            .unwrap();
        store.save(&mut opened).unwrap();
        content
    };
    assert!(
        store.migrate_board(&doc_id).is_err(),
        "a document is not a board"
    );
}

#[test]
fn reads_text_and_lists_as_json() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let mut opened = store.create_board("Summer sale launch").unwrap();
    let board_id = opened.board.id().to_owned();
    {
        let doc = opened.board.tracked.doc_mut();
        let connections = map_at(doc, &ROOT, "connections").unwrap();
        let entry = doc.put_object(&connections, "c1", ObjType::Map).unwrap();
        doc.put(&entry, "from_node", "n1").unwrap();
        doc.put(&entry, "to_node", "n2").unwrap();
        let label = doc.put_object(&entry, "label", ObjType::Text).unwrap();
        doc.splice_text(&label, 0, 0, "ships with").unwrap();
        let style = doc.put_object(&entry, "style", ObjType::Map).unwrap();
        let dash = doc.put_object(&style, "dash", ObjType::List).unwrap();
        doc.insert(&dash, 0, 4_i64).unwrap();
        doc.insert(&dash, 1, 2.5).unwrap();
    }
    store.save(&mut opened).unwrap();
    store.migrate_board(&board_id).unwrap();
    let records = store.open_board_records(&board_id, None).unwrap().records;
    assert_eq!(records["c1"]["label"], json!("ships with"));
    assert_eq!(records["c1"]["style"], json!({ "dash": [4, 2.5] }));
    assert!(
        opened
            .board
            .tracked
            .doc()
            .get(ROOT, "nodes")
            .unwrap()
            .is_some()
    );
}
