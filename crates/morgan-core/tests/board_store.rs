//! Acceptance: a board is an Automerge doc stored as an update log in SQLite,
//! and it comes back unchanged when the store is opened again.

use morgan_core::Store;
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
    assert_eq!(
        again.board.id(),
        first.board.id(),
        "the default board keeps its id"
    );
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
    let node = reopened
        .board
        .nodes()
        .into_iter()
        .find(|n| n.id == added)
        .expect("node survives reopen");
    assert_eq!(
        (node.x, node.y, node.w, node.h),
        (400.0, -120.0, 180.0, 150.0)
    );
    assert_eq!(node.mode, NodeMode::Minimized);
}

#[test]
fn every_seeded_node_has_its_content_doc() {
    let (_dir, path) = temp_store_path();
    let opened = Store::open(&path).unwrap().open_default_board().unwrap();

    for node in opened.board.nodes() {
        let content = opened
            .contents
            .get(&node.content_id)
            .expect("content doc is loaded with the board");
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
        opened
            .board
            .nodes()
            .into_iter()
            .find(|n| n.id == id)
            .unwrap()
            .content_id
    };

    let reopened = Store::open(&path).unwrap().open_default_board().unwrap();
    assert!(reopened.contents.contains_key(&content_id));
}

#[test]
fn ids_are_time_ordered_uuid_v7() {
    let (_dir, path) = temp_store_path();
    let opened = Store::open(&path).unwrap().open_default_board().unwrap();
    let mut ids: Vec<String> = vec![opened.board.id().to_owned()];
    ids.extend(
        opened
            .board
            .nodes()
            .into_iter()
            .flat_map(|n| [n.id, n.content_id]),
    );
    for id in &ids {
        assert_eq!(
            uuid::Uuid::parse_str(id).unwrap().get_version_num(),
            7,
            "{id} is not v7"
        );
    }
}

#[test]
fn reordering_a_node_survives_reopen() {
    let (_dir, path) = temp_store_path();
    let mut store = Store::open(&path).unwrap();
    let mut opened = store.open_default_board().unwrap();
    let bottom = opened.board.nodes()[0].id.clone();
    opened.board.reorder_node(&bottom, true).unwrap();
    store.save(&mut opened).unwrap();
    let mut reopened = store.open_default_board().unwrap();
    assert_eq!(reopened.board.nodes().last().unwrap().id, bottom);
    reopened.board.reorder_node(&bottom, false).unwrap();
    store.save(&mut reopened).unwrap();
    assert_eq!(
        store.open_default_board().unwrap().board.nodes()[0].id,
        bottom
    );
}
