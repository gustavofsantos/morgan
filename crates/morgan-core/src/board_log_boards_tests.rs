//! Board management on the op log (#178): create, list, rename, pin, archive, duplicate, place,
//! the Removed list, the launch board and the cutover migration.

use serde_json::{Value, json};

use crate::Store;
use crate::board::NodeKind;
use crate::board_log::region::Area;
use crate::board_log::{ItemUpdate, NewItem, Record};

fn store() -> (tempfile::TempDir, Store) {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(&dir.path().join("morgan.sqlite3")).unwrap();
    (dir, store)
}

fn node(kind: &str, text: &str, x: f64) -> NewItem {
    NewItem {
        record_type: "node".into(),
        fields: json!({ "kind": kind, "x": x, "y": 0 })
            .as_object()
            .unwrap()
            .clone(),
        text: Some(text.into()),
    }
}

fn items(store: &Store, board: &str) -> Vec<(String, Record)> {
    store.read_items(board, &Area::All).unwrap()
}

fn content_of(record: &Record) -> String {
    record["content_id"].as_str().unwrap().to_owned()
}

#[test]
fn a_new_board_is_listed_renamed_pinned_and_archived() {
    let (_dir, mut store) = store();
    let board = store.create_op_board("  Summer sale launch ").unwrap();
    assert!(store.board_on_op_log(&board).unwrap());
    let listed = store.list_boards().unwrap();
    assert_eq!(listed.len(), 1);
    assert_eq!(listed[0].title, "Summer sale launch");
    assert_eq!(listed[0].node_count, 0);
    assert!(listed[0].updated_at > 0);

    store.rename_board(&board, "Lumen & Co. launch").unwrap();
    store.pin_board(&board, true).unwrap();
    store.archive_board(&board, true).unwrap();
    let summary = store.board_summary(&board).unwrap();
    assert_eq!(summary.title, "Lumen & Co. launch");
    assert!(summary.pinned);
    let archived_at = summary.archived_at.unwrap();

    let ops = store.board_ops_since(&board, 0).unwrap().len();
    store.pin_board(&board, true).unwrap();
    store.archive_board(&board, true).unwrap();
    assert_eq!(
        store.board_ops_since(&board, 0).unwrap().len(),
        ops,
        "no-ops write nothing"
    );
    assert_eq!(
        store.board_summary(&board).unwrap().archived_at,
        Some(archived_at)
    );

    store.archive_board(&board, false).unwrap();
    assert_eq!(store.board_summary(&board).unwrap().archived_at, None);
    assert!(store.rename_board(&board, "  ").is_err());
}

#[test]
fn the_launch_board_is_seeded_on_the_op_log() {
    let (_dir, mut store) = store();
    let board = store.default_board().unwrap();
    assert_eq!(store.default_board().unwrap(), board);
    let nodes = items(&store, &board);
    let kinds: Vec<&str> = nodes
        .iter()
        .map(|(_, r)| r["kind"].as_str().unwrap())
        .collect();
    assert_eq!(kinds.len(), 2);
    assert!(kinds.contains(&"doc") && kinds.contains(&"postit"));
    let (records, opened) = store.open_op_board(&board).unwrap();
    assert_eq!(records.contents.len(), 2);
    assert_eq!(opened.contents.len(), 2);
}

#[test]
fn placing_content_and_sessions_lands_right_of_the_board() {
    let (_dir, mut store) = store();
    let board = store.create_op_board("Summer sale launch").unwrap();
    let ids = store
        .create_items(&board, &[node("doc", "Launch checklist", 0.0)])
        .unwrap();
    let doc = content_of(&items(&store, &board)[0].1);
    let placed = store.place_content(&board, &doc, None).unwrap();
    assert_eq!((placed.x, placed.y), (290.0 + 40.0, 0.0));
    let at = store.place_content(&board, &doc, Some((5.0, 6.0))).unwrap();
    assert_eq!((at.x, at.y), (5.0, 6.0));
    assert!(
        store
            .place_content(&board, &doc, Some((f64::NAN, 0.0)))
            .is_err()
    );

    let session = store.create_session("Copy assistant", json!({})).unwrap();
    let placed = store
        .place_session(&board, &session.id, Some((0.0, 400.0)))
        .unwrap();
    assert_eq!(placed.kind, NodeKind::Session);
    assert_eq!(items(&store, &board).len(), 4);
    assert_eq!(ids.len(), 1);

    let other = store.create_op_board("Peak season retro").unwrap();
    assert_eq!(store.other_board_count(&doc, &other).unwrap(), 1);
    assert_eq!(store.other_board_count(&doc, &board).unwrap(), 0);
}

#[test]
fn removed_nodes_are_listed_and_restored_with_their_note() {
    let (_dir, mut store) = store();
    let board = store.create_op_board("Summer sale launch").unwrap();
    let ids = store
        .create_items(
            &board,
            &[
                node("postit", "Ask Maya\nabout stock", 0.0),
                node("doc", "Price sheet", 300.0),
            ],
        )
        .unwrap();
    store.archive_items(&board, &ids).unwrap();
    let removed = store.removed_items(&board).unwrap();
    assert_eq!(removed.len(), 2);
    let note = removed.iter().find(|item| item.kind == "postit").unwrap();
    assert_eq!(note.title, "Ask Maya");

    store.restore_node(&board, &note.node_id).unwrap();
    assert_eq!(store.removed_items(&board).unwrap().len(), 1);
    assert!(
        store.restore_node(&board, &note.node_id).is_err(),
        "it is no longer removed"
    );
    assert_eq!(items(&store, &board).len(), 1);
}

#[test]
fn duplicating_copies_items_shares_documents_and_copies_notes() {
    let (_dir, mut store) = store();
    let board = store.create_op_board("Summer sale launch").unwrap();
    let ids = store
        .create_items(
            &board,
            &[
                node("doc", "Discount rules", 0.0),
                node("postit", "Ends Friday", 400.0),
                NewItem {
                    record_type: "connector".into(),
                    fields:
                        json!({ "from": { "item": 0 }, "to": { "item": 1 }, "label": "explains" })
                            .as_object()
                            .unwrap()
                            .clone(),
                    text: None,
                },
                NewItem {
                    record_type: "shape".into(),
                    fields: json!({ "x": 0, "y": 500, "w": 10, "h": 10 })
                        .as_object()
                        .unwrap()
                        .clone(),
                    text: None,
                },
            ],
        )
        .unwrap();
    store.archive_items(&board, &[ids[3].clone()]).unwrap();
    store.pin_board(&board, true).unwrap();

    let copy = store.duplicate_board(&board).unwrap();
    assert_eq!(copy.title, "Summer sale launch copy");
    assert!(!copy.pinned);
    let original: Vec<(String, Record)> = items(&store, &board);
    let copied = items(&store, &copy.id);
    assert_eq!(copied.len(), 3, "the archived shape stays behind");
    assert!(copied.iter().all(|(id, _)| !ids.contains(id)), "new ids");

    let by_kind = |list: &[(String, Record)], kind: &str| {
        list.iter()
            .find(|(_, r)| r.get("kind").and_then(Value::as_str) == Some(kind))
            .cloned()
            .unwrap()
    };
    assert_eq!(
        content_of(&by_kind(&copied, "doc").1),
        content_of(&by_kind(&original, "doc").1)
    );
    let note = content_of(&by_kind(&copied, "postit").1);
    assert_ne!(note, content_of(&by_kind(&original, "postit").1));
    assert_eq!(store.content_text(&note).unwrap(), "Ends Friday");
    let (_, connector) = copied
        .iter()
        .find(|(_, r)| r["type"] == "connector")
        .unwrap();
    assert_eq!(connector["from"]["id"], by_kind(&copied, "doc").0.as_str());
    assert_eq!(connector["to"]["id"], by_kind(&copied, "postit").0.as_str());
}

#[test]
fn a_person_moves_an_item_and_the_poll_sends_the_new_content_of_a_peer() {
    let (_dir, mut store) = store();
    let board = store.default_board().unwrap();
    let (records, mut opened) = store.open_op_board(&board).unwrap();
    let ids = store
        .create_items(&board, &[node("postit", "Gift wrap", 600.0)])
        .unwrap();
    let update = ItemUpdate {
        id: ids[0].clone(),
        fields: json!({ "x": 650 }).as_object().unwrap().clone(),
    };
    store.update_items(&board, &[update]).unwrap();
    let delta = store
        .poll_board_changes(&mut opened, records.cursor)
        .unwrap();
    assert_eq!(delta.ops.len(), 2);
    assert_eq!(delta.docs.len(), 1, "the new note, whole");
    assert_eq!(opened.contents.len(), 3);
}

#[test]
fn the_cutover_migration_moves_every_board_when_the_store_opens() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("morgan.sqlite3");
    let board = {
        let mut store = Store::open(&path).unwrap();
        let mut opened = store.create_board("Summer sale launch").unwrap();
        opened
            .create_node(NodeKind::PostIt, "Ask Maya", 0.0, 0.0)
            .unwrap();
        store.save(&mut opened).unwrap();
        let id = opened.board.id().to_owned();
        // Make the store look like one written before the cutover: drop back a version.
        store
            .conn
            .pragma_update(None, "user_version", crate::BOARD_CUTOVER_MIGRATION as i64)
            .unwrap();
        id
    };
    let store = Store::open(&path).unwrap();
    assert!(store.board_on_op_log(&board).unwrap());
    assert_eq!(store.read_items(&board, &Area::All).unwrap().len(), 1);
    assert_eq!(
        store.board_summary(&board).unwrap().title,
        "Summer sale launch"
    );
}

#[test]
fn a_connector_to_an_archived_item_is_hidden_until_the_item_returns() {
    let (_dir, mut store) = store();
    let board = store.create_op_board("Summer sale launch").unwrap();
    let ids = store
        .create_items(
            &board,
            &[
                node("doc", "Discount rules", 0.0),
                node("doc", "Price sheet", 400.0),
                NewItem {
                    record_type: "connector".into(),
                    fields: json!({ "from": { "item": 0 }, "to": { "item": 1 } })
                        .as_object()
                        .unwrap()
                        .clone(),
                    text: None,
                },
            ],
        )
        .unwrap();
    let archive_only_node = ItemUpdate {
        id: ids[1].clone(),
        fields: json!({ "archived_at": 1 }).as_object().unwrap().clone(),
    };
    store.update_items(&board, &[archive_only_node]).unwrap();
    assert_eq!(
        items(&store, &board).len(),
        1,
        "the connector hides with its end"
    );
    let restore = ItemUpdate {
        id: ids[1].clone(),
        fields: json!({ "archived_at": null }).as_object().unwrap().clone(),
    };
    store.update_items(&board, &[restore]).unwrap();
    assert_eq!(items(&store, &board).len(), 3);
}
