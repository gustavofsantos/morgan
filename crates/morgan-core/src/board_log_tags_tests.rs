//! Tags of op-log boards (#177): taggings come from the `board` record's `tag_ids`, with the same
//! merge and archive rules as other items, and a full rebuild gives the same rows.

use serde_json::json;

use crate::Store;
use crate::board_log::OpInput;
use crate::board_log::resolve::Record;

fn open_store(dir: &tempfile::TempDir) -> Store {
    Store::open(&dir.path().join("s.sqlite3")).unwrap()
}

/// A board born on the op log: only its `board` record, no `docs` row.
fn op_board(store: &mut Store, title: &str) -> String {
    let id = crate::board::new_id();
    let op = OpInput {
        record_id: id.clone(),
        record_type: "board".into(),
        set: json!({ "type": "board", "title": title })
            .as_object()
            .unwrap()
            .clone(),
    };
    store
        .write_board_ops(&id, &crate::board::new_id(), &[op])
        .unwrap();
    id
}

/// An Automerge board with one tag, migrated onto the op log.
fn migrated_board(store: &mut Store, path: &str) -> (String, String) {
    let id = store
        .create_board("Summer sale launch")
        .unwrap()
        .board
        .id()
        .to_owned();
    let tag = store.apply_tag_at_path(&id, path, true).unwrap();
    store.migrate_board(&id).unwrap();
    (id, tag)
}

fn paths(store: &mut Store, target: &str) -> Vec<String> {
    store
        .tags_of(target)
        .unwrap()
        .into_iter()
        .map(|tag| tag.path)
        .collect()
}

fn board_record(store: &Store, board_id: &str) -> Record {
    crate::board_log::tags::board_record(&store.conn, board_id)
        .unwrap()
        .unwrap()
}

fn taggings(store: &Store) -> Vec<(String, String, String)> {
    let mut statement = store
        .conn
        .prepare("SELECT target_id, target_kind, tag_id FROM taggings ORDER BY 1, 3")
        .unwrap();
    statement
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
}

#[test]
fn a_migrated_board_keeps_its_tags_from_the_board_record() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let (board, _) = migrated_board(&mut store, "launch/summer");
    assert_eq!(paths(&mut store, &board), ["launch/summer"]);
    let launch = store.tag_id_for_path("launch", false).unwrap();
    let items = store.tag_items(&launch).unwrap();
    assert_eq!(items.len(), 1);
    assert_eq!(
        (items[0].target_kind.as_str(), items[0].title.as_str()),
        ("board", "Summer sale launch")
    );
}

#[test]
fn apply_and_remove_write_the_board_record_as_an_op() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let board = op_board(&mut store, "Returns");
    let tag = store
        .apply_tag_at_path(&board, "orders/returns", true)
        .unwrap();
    store.apply_tag(&board, &tag).unwrap();
    assert_eq!(board_record(&store, &board)["tag_ids"], json!([tag]));
    assert_eq!(paths(&mut store, &board), ["orders/returns"]);
    store.remove_tag(&board, &tag).unwrap();
    assert_eq!(board_record(&store, &board)["tag_ids"], json!([]));
    assert!(paths(&mut store, &board).is_empty());
    let ops: i64 = store
        .conn
        .query_row(
            "SELECT COUNT(*) FROM board_ops WHERE board_id = ?1",
            [&board],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(
        ops, 3,
        "create, apply once (the second apply wrote nothing), remove"
    );
}

#[test]
fn merges_and_archives_follow_the_same_rules_as_other_items() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let (board, launch) = migrated_board(&mut store, "launch");
    let campaigns = store.tag_id_for_path("campaigns", true).unwrap();
    let unrelated = store.tag_id_for_path("returns", true).unwrap();
    assert_eq!(paths(&mut store, &board), ["launch"]);
    // A change to an unrelated tag recomputes every item's taggings: the board keeps its own.
    store.archive_tag(&unrelated).unwrap();
    assert_eq!(paths(&mut store, &board), ["launch"]);
    store.merge_tag(&launch, &campaigns).unwrap();
    assert_eq!(paths(&mut store, &board), ["campaigns"]);
    assert_eq!(
        board_record(&store, &board)["tag_ids"],
        json!([launch]),
        "a merge rewrites no item"
    );
    store.archive_tag(&campaigns).unwrap();
    assert!(paths(&mut store, &board).is_empty());
}

#[test]
fn a_full_rebuild_gives_the_same_taggings() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let (migrated, _) = migrated_board(&mut store, "launch/summer");
    let born = op_board(&mut store, "Returns");
    store.apply_tag_at_path(&born, "orders", true).unwrap();
    let automerge = store
        .create_board("Lumen & Co.")
        .unwrap()
        .board
        .id()
        .to_owned();
    store.apply_tag_at_path(&automerge, "orders", true).unwrap();
    store.catch_up_index().unwrap();
    let caught_up = taggings(&store);
    assert_eq!(caught_up.len(), 3);
    assert!(
        caught_up
            .iter()
            .any(|(id, kind, _)| id == &migrated && kind == "board")
    );
    store.rebuild_index().unwrap();
    assert_eq!(taggings(&store), caught_up);
}

#[test]
fn untagged_lists_op_log_boards_by_their_record() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let (tagged, _) = migrated_board(&mut store, "launch");
    let bare = op_board(&mut store, "Returns");
    let archived = op_board(&mut store, "Old launch");
    let archive = OpInput {
        record_id: archived.clone(),
        record_type: "board".into(),
        set: json!({ "archived_at": 1 }).as_object().unwrap().clone(),
    };
    store
        .write_board_ops(&archived, &crate::board::new_id(), &[archive])
        .unwrap();
    let untagged = store.untagged_items().unwrap();
    let boards: Vec<(&str, &str)> = untagged
        .iter()
        .filter(|item| item.target_kind == "board")
        .map(|item| (item.target_id.as_str(), item.title.as_str()))
        .collect();
    assert_eq!(boards, [(bare.as_str(), "Returns")]);
    assert!(untagged.iter().all(|item| item.target_id != tagged));
}
