use super::*;
use crate::board::{Board, NodeKind, OpenedBoard};

fn open_store(dir: &tempfile::TempDir) -> Store {
    Store::open(&dir.path().join("s.sqlite3")).unwrap()
}

/// A saved board holding one node of `kind`. Returns (board id, content id of the node).
fn save_board_with(store: &mut Store, title: &str, kind: NodeKind, text: &str) -> (String, String) {
    let mut opened = OpenedBoard {
        board: Board::create(title).unwrap(),
        contents: Default::default(),
    };
    let (_, content_id) = opened.create_node(kind, text, 0.0, 0.0).unwrap();
    let board_id = opened.board.id().to_owned();
    store.save(&mut opened).unwrap();
    (board_id, content_id)
}

#[test]
fn lists_untagged_boards_docs_and_post_its_boards_first() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let (board, doc) = save_board_with(&mut store, "Orders", NodeKind::Doc, "Peak season notes");
    let (_, post_it) = save_board_with(&mut store, "Other", NodeKind::PostIt, "call the courier");

    let items = store.untagged_items().unwrap();
    let kinds: Vec<&str> = items.iter().map(|item| item.target_kind.as_str()).collect();
    assert_eq!(kinds, ["board", "board", "doc", "postit"]);
    assert!(
        items
            .iter()
            .any(|item| item.target_id == board && item.title == "Orders")
    );
    assert!(
        items
            .iter()
            .any(|item| item.target_id == doc && item.title == "Peak season notes")
    );
    assert!(
        items
            .iter()
            .any(|item| item.target_id == post_it && item.title == "call the courier")
    );
}

#[test]
fn tagging_takes_an_item_out_and_removing_the_tag_puts_it_back() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let (board, _) = save_board_with(&mut store, "Orders", NodeKind::Doc, "Peak season notes");
    let tag = store.create_tag(None, "catalog").unwrap();

    store.apply_tag(&board, &tag).unwrap();
    assert!(
        store
            .untagged_items()
            .unwrap()
            .iter()
            .all(|item| item.target_id != board)
    );

    store.remove_tag(&board, &tag).unwrap();
    assert!(
        store
            .untagged_items()
            .unwrap()
            .iter()
            .any(|item| item.target_id == board)
    );
}

#[test]
fn an_item_whose_only_tag_is_archived_is_untagged() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let (board, _) = save_board_with(&mut store, "Orders", NodeKind::Doc, "Peak season notes");
    let tag = store.create_tag(None, "old").unwrap();
    store.apply_tag(&board, &tag).unwrap();
    store.archive_tag(&tag).unwrap();

    assert!(
        store
            .untagged_items()
            .unwrap()
            .iter()
            .any(|item| item.target_id == board)
    );
}

#[test]
fn archived_boards_are_left_out() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let (board, _) = save_board_with(&mut store, "Old", NodeKind::Doc, "gone");
    store.edit_board(&board, |b| b.set_archived(true)).unwrap();

    let items = store.untagged_items().unwrap();
    assert!(items.iter().all(|item| item.target_id != board));
}
