use automerge::{ROOT, transaction::Transactable};

use super::*;
use crate::board::{Board, NodeKind, OpenedBoard, map_at};
use crate::removal::RemovedItem;

fn open_store(dir: &tempfile::TempDir) -> Store {
    Store::open(&dir.path().join("s.sqlite3")).unwrap()
}

/// A saved board with a doc and a note. Returns (board, doc node, doc, note node, note).
fn board_with_doc_and_note(store: &mut Store) -> (String, String, String, String, String) {
    let mut opened = OpenedBoard {
        board: Board::create("Summer sale launch").unwrap(),
        contents: Default::default(),
    };
    let (doc_node, doc) = opened
        .create_node(NodeKind::Doc, "Checkout steps", 0.0, 0.0)
        .unwrap();
    let (note_node, note) = opened
        .create_node(
            NodeKind::PostIt,
            "call the courier\nabout the late parcels",
            400.0,
            0.0,
        )
        .unwrap();
    let board = opened.board.id().to_owned();
    store.save(&mut opened).unwrap();
    (board, doc_node, doc, note_node, note)
}

/// Archives nodes, and optionally note contents, the way the app's delete does.
fn remove(store: &mut Store, board: &str, node_ids: &[&str], at: i64) {
    store
        .edit_board(board, |b| {
            let doc = b.tracked_mut().doc_mut();
            let nodes = map_at(doc, &ROOT, "nodes")?;
            for id in node_ids {
                let entry = map_at(doc, &nodes, id)?;
                doc.put(&entry, "archived_at", at)?;
            }
            Ok(())
        })
        .unwrap();
}

fn archive_note(store: &mut Store, note: &str) {
    let tx = store.conn.transaction().unwrap();
    let mut tracked =
        crate::board::TrackedDoc::loaded(note.to_owned(), replay_doc(&tx, note).unwrap());
    tracked.doc_mut().put(ROOT, "archived_at", 5).unwrap();
    append_changes(&tx, &mut tracked, "postit", &mut Appended::default()).unwrap();
    tx.commit().unwrap();
}

#[test]
fn removed_items_lists_removed_docs_and_notes_newest_first() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let (board, doc_node, doc, note_node, note) = board_with_doc_and_note(&mut store);
    assert!(store.removed_items(&board).unwrap().is_empty());

    remove(&mut store, &board, &[&doc_node], 10);
    remove(&mut store, &board, &[&note_node], 20);
    archive_note(&mut store, &note);

    let removed = store.removed_items(&board).unwrap();
    assert_eq!(
        removed,
        vec![
            RemovedItem {
                node_id: note_node.clone(),
                content_id: note.clone(),
                kind: "postit".to_owned(),
                title: "call the courier".to_owned(),
                removed_at: 20,
            },
            RemovedItem {
                node_id: doc_node.clone(),
                content_id: doc.clone(),
                kind: "doc".to_owned(),
                title: "Checkout steps".to_owned(),
                removed_at: 10,
            },
        ]
    );

    // A document placed back through another node is not listed as removed.
    store.place_content(&board, &doc, None).unwrap();
    let removed = store.removed_items(&board).unwrap();
    assert_eq!(removed.len(), 1);
    assert_eq!(removed[0].content_id, note);
}

#[test]
fn restoring_a_note_brings_back_its_node_and_content() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let (board, _, _, note_node, note) = board_with_doc_and_note(&mut store);
    remove(&mut store, &board, &[&note_node], 20);
    archive_note(&mut store, &note);
    assert!(
        store
            .library()
            .unwrap()
            .iter()
            .any(|item| item.content_id == note && item.archived_at.is_some())
    );

    store.restore_node(&board, &note_node).unwrap();

    let opened = store.open_board(&board).unwrap();
    assert!(opened.board.nodes().iter().any(|node| node.id == note_node));
    assert!(store.removed_items(&board).unwrap().is_empty());
    let item = store
        .library()
        .unwrap()
        .into_iter()
        .find(|item| item.content_id == note)
        .unwrap();
    assert_eq!(item.archived_at, None);
}

#[test]
fn restoring_a_doc_node_leaves_the_doc_archive_state_alone() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let (board, doc_node, doc, _, _) = board_with_doc_and_note(&mut store);
    remove(&mut store, &board, &[&doc_node], 10);
    store
        .edit_doc(&doc, None, |content| {
            content
                .tracked_mut()
                .doc_mut()
                .put(ROOT, "archived_at", 3)?;
            Ok(())
        })
        .unwrap();

    store.restore_node(&board, &doc_node).unwrap();
    assert!(
        store
            .open_board(&board)
            .unwrap()
            .board
            .nodes()
            .iter()
            .any(|node| node.id == doc_node)
    );
    let item = store
        .library()
        .unwrap()
        .into_iter()
        .find(|item| item.content_id == doc)
        .unwrap();
    assert_eq!(item.archived_at, Some(3));
}

#[test]
fn restore_refuses_an_active_or_unknown_node() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let (board, doc_node, ..) = board_with_doc_and_note(&mut store);
    assert!(matches!(
        store.restore_node(&board, &doc_node),
        Err(Error::InvalidBoardEdit(_))
    ));
    assert!(matches!(
        store.restore_node(&board, "nope"),
        Err(Error::InvalidBoardEdit(_))
    ));
    assert!(matches!(
        store.removed_items("nope"),
        Err(Error::DocMissing(_))
    ));
}

#[test]
fn a_removed_todo_list_is_listed_with_its_title_and_comes_back_with_its_items() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let mut opened = OpenedBoard {
        board: Board::create("Summer sale launch").unwrap(),
        contents: Default::default(),
    };
    let (node, list) = opened
        .create_node(NodeKind::Todo, "Launch checklist", 0.0, 0.0)
        .unwrap();
    opened
        .contents
        .get_mut(&list)
        .unwrap()
        .add_todo_item(None, "Photograph the linen range")
        .unwrap();
    let board = opened.board.id().to_owned();
    store.save(&mut opened).unwrap();

    remove(&mut store, &board, &[&node], 30);
    let removed = store.removed_items(&board).unwrap();
    assert_eq!(removed.len(), 1);
    assert_eq!(
        (removed[0].kind.as_str(), removed[0].title.as_str()),
        ("todo", "Launch checklist")
    );

    store.restore_node(&board, &node).unwrap();
    assert!(store.removed_items(&board).unwrap().is_empty());
    let items = store.open_todo(&list).unwrap().todo_items();
    assert_eq!(items.len(), 1);
    assert_eq!(items[0].text, "Photograph the linen range");
}
