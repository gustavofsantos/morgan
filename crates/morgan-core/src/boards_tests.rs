use crate::board::NodeKind;
use crate::{Error, Store};

fn store() -> (tempfile::TempDir, Store) {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(&dir.path().join("store.sqlite")).unwrap();
    (dir, store)
}

#[test]
fn boards_are_created_renamed_pinned_and_archived_as_board_fields() {
    let (dir, mut store) = store();
    let seeded = store.open_default_board().unwrap();
    let seeded_id = seeded.board.id().to_owned();
    let created_id = store
        .create_board("  Roadmap  ")
        .unwrap()
        .board
        .id()
        .to_owned();

    let list = store.list_boards().unwrap();
    assert_eq!(list.len(), 2);
    let seeded_summary = list.iter().find(|board| board.id == seeded_id).unwrap();
    assert_eq!(seeded_summary.title, "My board");
    assert_eq!(seeded_summary.node_count, 2);
    let created = store.board_summary(&created_id).unwrap();
    assert_eq!(created.title, "Roadmap");
    assert!(!created.pinned);
    assert_eq!(created.archived_at, None);
    assert_eq!(created.node_count, 0);
    assert!(created.updated_at > 0);

    store
        .edit_board(&created_id, |board| board.set_title("  Q3 plan "))
        .unwrap();
    store
        .edit_board(&created_id, |board| board.set_pinned(true))
        .unwrap();
    store
        .edit_board(&created_id, |board| board.set_archived(true))
        .unwrap();
    let archived = store.board_summary(&created_id).unwrap();
    assert_eq!(archived.title, "Q3 plan");
    assert!(archived.pinned);
    assert!(archived.archived_at.is_some());
    assert!(archived.updated_at >= created.updated_at);

    store
        .edit_board(&created_id, |board| board.set_archived(false))
        .unwrap();
    assert_eq!(store.board_summary(&created_id).unwrap().archived_at, None);

    // The fields survive a fresh connection, as another process would see them.
    drop(store);
    let reopened = Store::open(&dir.path().join("store.sqlite")).unwrap();
    let after = reopened.board_summary(&created_id).unwrap();
    assert_eq!(after.title, "Q3 plan");
    assert!(after.pinned);
}

#[test]
fn a_refused_board_edit_stores_nothing() {
    let (_dir, mut store) = store();
    let id = store.create_board("Notes").unwrap().board.id().to_owned();

    let refused = store.edit_board(&id, |board| {
        board.set_pinned(true)?;
        Err::<(), _>(Error::InvalidBoardEdit("stop".to_owned()))
    });

    assert!(matches!(refused, Err(Error::InvalidBoardEdit(_))));
    assert!(!store.board_summary(&id).unwrap().pinned);
}

#[test]
fn an_empty_title_is_refused_and_leaves_the_title() {
    let (_dir, mut store) = store();
    let id = store.create_board("Notes").unwrap().board.id().to_owned();

    let refused = store.edit_board(&id, |board| board.set_title("   "));

    assert!(matches!(refused, Err(Error::InvalidBoardEdit(_))));
    assert!(matches!(
        store.create_board(""),
        Err(Error::InvalidBoardEdit(_))
    ));
    assert_eq!(store.board_summary(&id).unwrap().title, "Notes");
}

#[test]
fn only_boards_are_listed_or_edited() {
    let (_dir, mut store) = store();
    let seeded = store.open_default_board().unwrap();
    let content_id = seeded
        .board
        .nodes()
        .into_iter()
        .find(|node| node.kind == NodeKind::Doc)
        .unwrap()
        .content_id;

    assert!(matches!(
        store.board_summary(&content_id),
        Err(Error::DocMissing(_))
    ));
    assert!(matches!(
        store.edit_board(&content_id, |board| board.set_pinned(true)),
        Err(Error::DocMissing(_))
    ));
    assert!(matches!(
        store.set_last_opened(&content_id),
        Err(Error::DocMissing(_))
    ));
}

#[test]
fn the_last_opened_board_is_the_one_the_app_opens_next() {
    let (_dir, mut store) = store();
    let launch_board = store.open_default_board().unwrap().board.id().to_owned();
    let roadmap = store.create_board("Roadmap").unwrap().board.id().to_owned();

    store.set_last_opened(&roadmap).unwrap();

    assert_eq!(
        store.open_default_board().unwrap().board.id(),
        roadmap.as_str()
    );
    store.set_last_opened(&launch_board).unwrap();
    assert_eq!(
        store.open_default_board().unwrap().board.id(),
        launch_board.as_str()
    );
}

#[test]
fn archiving_keeps_nodes_and_their_content() {
    let (_dir, mut store) = store();
    let mut opened = store.create_board("Scratch").unwrap();
    let id = opened.board.id().to_owned();
    opened
        .create_node(NodeKind::PostIt, "keep me", 0.0, 0.0)
        .unwrap();
    store.save(&mut opened).unwrap();

    store
        .edit_board(&id, |board| board.set_archived(true))
        .unwrap();

    let summary = store.board_summary(&id).unwrap();
    assert!(summary.archived_at.is_some());
    assert_eq!(summary.node_count, 1);
}
