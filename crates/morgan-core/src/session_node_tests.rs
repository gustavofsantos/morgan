use automerge::{ObjType, ROOT, transaction::Transactable};
use serde_json::json;

use super::*;
use crate::board::{NodeKind, map_at};

fn open_store(dir: &tempfile::TempDir) -> Store {
    Store::open(&dir.path().join("s.sqlite3")).unwrap()
}

/// A store with a board, a session holding one transcript item, and a node placing it.
fn board_with_session(store: &mut Store) -> (String, String, String) {
    let board = store
        .create_board("Summer sale launch")
        .unwrap()
        .board
        .id()
        .to_owned();
    let session = store.create_session("Copy assistant", json!({})).unwrap();
    store
        .append_session_item(&session.id, 0, "user", &json!({"text": "hi"}))
        .unwrap();
    let placed = store
        .place_session(&board, &session.id, Some((10.0, 20.0)))
        .unwrap();
    assert_eq!(placed.kind, NodeKind::Session);
    (board, session.id, placed.node_id)
}

fn archive(store: &mut Store, board: &str, node_id: &str) {
    store
        .edit_board(board, |b| {
            let doc = b.tracked_mut().doc_mut();
            let nodes = map_at(doc, &ROOT, "nodes")?;
            let entry = map_at(doc, &nodes, node_id)?;
            doc.put(&entry, "archived_at", 7)?;
            Ok(())
        })
        .unwrap();
}

#[test]
fn a_session_node_opens_moves_and_resizes_like_any_node() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let (board, session, node_id) = board_with_session(&mut store);

    store
        .edit_board(&board, |b| b.move_node(&node_id, 50.0, 60.0))
        .unwrap();
    let opened = store.open_board(&board).unwrap();
    let nodes = opened.board.nodes();
    assert_eq!(nodes.len(), 1);
    assert_eq!(nodes[0].kind, NodeKind::Session);
    assert_eq!(nodes[0].content_id, session);
    assert_eq!((nodes[0].x, nodes[0].y), (50.0, 60.0));
    assert_eq!((nodes[0].w, nodes[0].h), (148.0, 136.0));
    assert!(opened.contents.is_empty());
}

#[test]
fn placing_a_missing_session_is_refused() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let board = store
        .create_board("Summer sale launch")
        .unwrap()
        .board
        .id()
        .to_owned();
    assert!(matches!(
        store.place_session(&board, "missing", None),
        Err(Error::SessionMissing)
    ));
}

#[test]
fn archiving_a_session_node_keeps_the_session_and_its_transcript_and_can_be_restored() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let (board, session, node_id) = board_with_session(&mut store);

    archive(&mut store, &board, &node_id);
    assert!(store.open_board(&board).unwrap().board.nodes().is_empty());
    assert!(store.session(&session).unwrap().archived_at.is_none());
    assert_eq!(store.session_items(&session).unwrap().len(), 1);
    let removed = store.removed_items(&board).unwrap();
    assert_eq!(removed.len(), 1);
    assert_eq!(removed[0].kind, "session");
    assert_eq!(removed[0].title, "Copy assistant");

    store.restore_node(&board, &node_id).unwrap();
    assert_eq!(store.open_board(&board).unwrap().board.nodes().len(), 1);
}

#[test]
fn a_reader_skips_a_node_of_an_unknown_kind() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let (board, _, node_id) = board_with_session(&mut store);
    store
        .edit_board(&board, |b| {
            let doc = b.tracked_mut().doc_mut();
            let nodes = map_at(doc, &ROOT, "nodes")?;
            let entry = map_at(doc, &nodes, &node_id)?;
            doc.put(&entry, "kind", "hologram")?;
            let extra = doc.put_object(&nodes, "future", ObjType::Map)?;
            doc.put(&extra, "kind", "hologram")?;
            Ok(())
        })
        .unwrap();
    let opened = store.open_board(&board).unwrap();
    assert!(opened.board.nodes().is_empty());
    assert_eq!(store.board_summary(&board).unwrap().node_count, 0);
}
