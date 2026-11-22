use automerge::{ROOT, ReadDoc, transaction::Transactable};

use crate::board::{Node, NodeKind};
use crate::{Error, Store};

fn store() -> (tempfile::TempDir, Store) {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(&dir.path().join("store.sqlite")).unwrap();
    (dir, store)
}

#[test]
#[expect(
    clippy::cognitive_complexity,
    reason = "legacy: over the complexity limit; shrink it, never grow it"
)]
fn boards_are_created_renamed_pinned_and_archived_as_board_fields() {
    let (dir, mut store) = store();
    let seeded = store.open_default_board().unwrap();
    let seeded_id = seeded.board.id().to_owned();
    let created_id = store
        .create_board("  Summer sale launch  ")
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
    assert_eq!(created.title, "Summer sale launch");
    assert!(!created.pinned);
    assert_eq!(created.archived_at, None);
    assert_eq!(created.node_count, 0);
    assert!(created.updated_at > 0);

    store
        .edit_board(&created_id, |board| board.set_title("  Peak season retro "))
        .unwrap();
    store
        .edit_board(&created_id, |board| board.set_pinned(true))
        .unwrap();
    store
        .edit_board(&created_id, |board| board.set_archived(true))
        .unwrap();
    let archived = store.board_summary(&created_id).unwrap();
    assert_eq!(archived.title, "Peak season retro");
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
    assert_eq!(after.title, "Peak season retro");
    assert!(after.pinned);
}

#[test]
fn a_refused_board_edit_stores_nothing() {
    let (_dir, mut store) = store();
    let id = store
        .create_board("Checkout redesign")
        .unwrap()
        .board
        .id()
        .to_owned();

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
    let id = store
        .create_board("Checkout redesign")
        .unwrap()
        .board
        .id()
        .to_owned();

    let refused = store.edit_board(&id, |board| board.set_title("   "));

    assert!(matches!(refused, Err(Error::InvalidBoardEdit(_))));
    assert!(matches!(
        store.create_board(""),
        Err(Error::InvalidBoardEdit(_))
    ));
    assert_eq!(store.board_summary(&id).unwrap().title, "Checkout redesign");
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
    let summer_sale = store
        .create_board("Summer sale launch")
        .unwrap()
        .board
        .id()
        .to_owned();

    store.set_last_opened(&summer_sale).unwrap();

    assert_eq!(
        store.open_default_board().unwrap().board.id(),
        summer_sale.as_str()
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
    let mut opened = store.create_board("Returns and exchanges flow").unwrap();
    let id = opened.board.id().to_owned();
    opened
        .create_node(NodeKind::PostIt, "Restock the linen napkins", 0.0, 0.0)
        .unwrap();
    store.save(&mut opened).unwrap();

    store
        .edit_board(&id, |board| board.set_archived(true))
        .unwrap();

    let summary = store.board_summary(&id).unwrap();
    assert!(summary.archived_at.is_some());
    assert_eq!(summary.node_count, 1);
}

/// Archives a node or connection the way a peer does: a field on its entry in the board doc.
fn archive_entry(store: &mut Store, board_id: &str, map_key: &str, entry_id: &str) {
    store
        .edit_board(board_id, |board| {
            let doc = board.tracked_mut().doc_mut();
            let map = doc.get(ROOT, map_key).unwrap().unwrap().1;
            let entry = doc.get(&map, entry_id).unwrap().unwrap().1;
            doc.put(&entry, "archived_at", 1).unwrap();
            Ok(())
        })
        .unwrap();
}

#[test]
#[expect(
    clippy::cognitive_complexity,
    reason = "legacy: over the complexity limit; shrink it, never grow it"
)]
fn a_duplicate_shares_docs_copies_notes_and_keeps_layout_under_new_ids_with_the_same_tags() {
    let (_dir, mut store) = store();
    let original = store.open_default_board().unwrap();
    let id = original.board.id().to_owned();
    let tag = store.create_tag(None, "catalog").unwrap();
    store.apply_tag(&id, &tag).unwrap();
    let seeded = original.board.nodes();
    store
        .edit_board(&id, |board| {
            board
                .add_connection(&seeded[0].id, &seeded[1].id, Some("feeds"))
                .map(|_| ())
        })
        .unwrap();
    let before = store.open_board(&id).unwrap();

    let copy = store.duplicate_board(&id).unwrap();

    assert_ne!(copy.id, id);
    assert_eq!(copy.title, "My board copy");
    assert!(!copy.pinned);
    assert_eq!(copy.archived_at, None);
    assert_eq!(copy.node_count, 2);
    let copied = store.open_board(&copy.id).unwrap();
    let copied_nodes = copied.board.nodes();
    assert_eq!(copied_nodes.len(), seeded.len());
    for (old, new) in seeded.iter().zip(&copied_nodes) {
        assert_ne!(new.id, old.id);
        assert_eq!(
            new,
            &Node {
                id: new.id.clone(),
                content_id: new.content_id.clone(),
                ..old.clone()
            }
        );
        assert!(copied.contents.contains_key(&new.content_id));
        if old.kind == NodeKind::Doc {
            assert_eq!(new.content_id, old.content_id, "documents are shared");
        } else {
            // A note lives on one board: the copy has its own note with the same text.
            assert_ne!(new.content_id, old.content_id);
            assert_eq!(
                copied.contents[&new.content_id].text(),
                before.contents[&old.content_id].text()
            );
        }
    }
    let copied_connections = copied.board.connections();
    assert_eq!(copied_connections.len(), 1);
    let connection = &copied_connections[0];
    assert_ne!(connection.id, before.board.connections()[0].id);
    assert_eq!(connection.from_node, copied_nodes[0].id);
    assert_eq!(connection.to_node, copied_nodes[1].id);
    assert_eq!(connection.label.as_deref(), Some("feeds"));
    let tags: Vec<String> = store
        .tags_of(&copy.id)
        .unwrap()
        .into_iter()
        .map(|tag| tag.path)
        .collect();
    assert_eq!(tags, vec!["catalog"]);

    // The original keeps its title, nodes, connection and tags.
    let after = store.open_board(&id).unwrap();
    assert_eq!(after.board.title(), "My board");
    assert_eq!(after.board.nodes(), before.board.nodes());
    assert_eq!(after.board.connections(), before.board.connections());
    assert_eq!(store.tags_of(&id).unwrap().len(), 1);
    // The copy is a board of its own: renaming it leaves the original alone.
    store
        .edit_board(&copy.id, |board| board.set_title("Peak season retro"))
        .unwrap();
    assert_eq!(store.board_summary(&id).unwrap().title, "My board");
}

#[test]
fn a_duplicate_skips_archived_nodes_and_connections_and_is_neither_pinned_nor_archived() {
    let (_dir, mut store) = store();
    let id = store.open_default_board().unwrap().board.id().to_owned();
    let seeded = store.open_board(&id).unwrap().board.nodes();
    store
        .edit_board(&id, |board| {
            board
                .add_connection(&seeded[0].id, &seeded[1].id, None)
                .map(|_| ())
        })
        .unwrap();
    let connection = store.open_board(&id).unwrap().board.connections()[0]
        .id
        .clone();
    archive_entry(&mut store, &id, "connections", &connection);
    archive_entry(&mut store, &id, "nodes", &seeded[1].id);
    store
        .edit_board(&id, |board| board.set_pinned(true))
        .unwrap();
    store
        .edit_board(&id, |board| board.set_archived(true))
        .unwrap();

    let copy = store.duplicate_board(&id).unwrap();

    assert_eq!(copy.node_count, 1);
    assert!(!copy.pinned);
    assert_eq!(copy.archived_at, None);
    let copied = store.open_board(&copy.id).unwrap().board;
    assert!(copied.connections().is_empty());
    assert_eq!(copied.nodes()[0].content_id, seeded[0].content_id);
    assert!(store.board_summary(&id).unwrap().archived_at.is_some());
}

#[test]
fn a_duplicate_needs_a_board() {
    let (_dir, mut store) = store();
    let content_id = store
        .open_default_board()
        .unwrap()
        .board
        .nodes()
        .into_iter()
        .find(|node| node.kind == NodeKind::Doc)
        .unwrap()
        .content_id;

    assert!(matches!(
        store.duplicate_board(&content_id),
        Err(Error::DocMissing(_))
    ));
    assert!(matches!(
        store.duplicate_board("not-a-board"),
        Err(Error::DocMissing(_))
    ));
}

#[test]
fn a_duplicated_note_keeps_its_tags_and_edits_stay_on_their_own_board() {
    let (_dir, mut store) = store();
    let original = store.open_default_board().unwrap();
    let id = original.board.id().to_owned();
    let note = original
        .board
        .nodes()
        .into_iter()
        .find(|node| node.kind == NodeKind::PostIt)
        .unwrap()
        .content_id;
    let tag = store.create_tag(None, "ideas").unwrap();
    store.apply_tag(&note, &tag).unwrap();

    let copy = store.duplicate_board(&id).unwrap();
    let copied_note = store
        .open_board(&copy.id)
        .unwrap()
        .board
        .nodes()
        .into_iter()
        .find(|node| node.kind == NodeKind::PostIt)
        .unwrap()
        .content_id;
    assert_ne!(copied_note, note);
    let paths: Vec<String> = store
        .tags_of(&copied_note)
        .unwrap()
        .into_iter()
        .map(|tag| tag.path)
        .collect();
    assert_eq!(paths, vec!["ideas"]);
    assert_eq!(store.placements_of(&note).unwrap().len(), 1);
    assert_eq!(store.placements_of(&copied_note).unwrap().len(), 1);
}
