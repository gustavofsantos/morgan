use super::*;
use crate::board::{Board, NodeKind, OpenedBoard};

fn open_store(dir: &tempfile::TempDir) -> Store {
    Store::open(&dir.path().join("s.sqlite3")).unwrap()
}

/// A saved board with one doc node. Returns the doc's content id.
fn save_doc(store: &mut Store, title: &str) -> String {
    let mut opened = OpenedBoard {
        board: Board::create("Summer sale launch").unwrap(),
        contents: Default::default(),
    };
    let (_, content_id) = opened.create_node(NodeKind::Doc, title, 0.0, 0.0).unwrap();
    store.save(&mut opened).unwrap();
    content_id
}

#[test]
fn lists_each_active_tag_of_each_item_with_its_path() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let doc = save_doc(&mut store, "Shipment");
    let sku = store.tag_id_for_path("catalog/sku", true).unwrap();
    let urgent = store.create_tag(None, "urgent").unwrap();
    store.apply_tag(&doc, &sku).unwrap();
    store.apply_tag(&doc, &urgent).unwrap();

    let rows = store.item_tags().unwrap();
    let paths: Vec<&str> = rows.iter().map(|row| row.path.as_str()).collect();
    assert_eq!(paths, ["catalog/sku", "urgent"]);
    assert!(rows.iter().all(|row| row.target_id == doc));
}

#[test]
fn merged_and_archived_tags_resolve_or_drop_out() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let doc = save_doc(&mut store, "Shipment");
    let old = store.create_tag(None, "old").unwrap();
    let new = store.create_tag(None, "new").unwrap();
    let gone = store.create_tag(None, "gone").unwrap();
    store.apply_tag(&doc, &old).unwrap();
    store.apply_tag(&doc, &gone).unwrap();
    store.merge_tag(&old, &new).unwrap();
    store.archive_tag(&gone).unwrap();

    let rows = store.item_tags().unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(
        (rows[0].id.as_str(), rows[0].path.as_str()),
        (new.as_str(), "new")
    );
}
