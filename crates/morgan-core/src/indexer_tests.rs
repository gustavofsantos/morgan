use super::*;
use crate::board::{Board, NodeKind, OpenedBoard, TrackedDoc};
use crate::indexer::meta;
use automerge::{ROOT, transaction::Transactable};

type TagPathRow = (String, Option<String>, String);
type TaggingRow = (String, String, String);

fn open_store(dir: &tempfile::TempDir) -> Store {
    Store::open(&dir.path().join("s.sqlite3")).unwrap()
}

/// A doc on a fresh board, saved. Returns its content id.
fn save_doc(store: &mut Store, title: &str) -> String {
    let mut opened = OpenedBoard {
        board: Board::create("Board").unwrap(),
        contents: Default::default(),
    };
    let (_, content_id) = opened.create_node(NodeKind::Doc, title, 0.0, 0.0).unwrap();
    store.save(&mut opened).unwrap();
    content_id
}

/// The derived rows, in a fixed order, as the indexer left them.
fn derived_rows(store: &Store) -> (Vec<TagPathRow>, Vec<TaggingRow>) {
    let paths: Vec<TagPathRow> = {
        let mut statement = store
            .conn
            .prepare("SELECT tag_id, parent_id, path FROM tag_paths ORDER BY tag_id")
            .unwrap();
        statement
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, Option<String>>(1)?,
                    row.get::<_, String>(2)?,
                ))
            })
            .unwrap()
            .map(|row| row.unwrap())
            .collect()
    };
    let taggings: Vec<TaggingRow> = {
        let mut statement = store
            .conn
            .prepare(
                "SELECT target_id, target_kind, tag_id FROM taggings ORDER BY target_id, tag_id",
            )
            .unwrap();
        statement
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                ))
            })
            .unwrap()
            .map(|row| row.unwrap())
            .collect()
    };
    (paths, taggings)
}

fn watermark(store: &Store) -> i64 {
    meta(&store.conn, "indexed_seq")
        .unwrap()
        .unwrap()
        .parse()
        .unwrap()
}

/// A tree with a merge, a rename and an archive, touching items on both sides of each change.
fn populate(store: &mut Store) -> (String, String) {
    let billing = store.create_tag(None, "billing").unwrap();
    let sap = store.create_tag(Some(&billing), "sap").unwrap();
    let travel = store.create_tag(None, "travel").unwrap();
    let doc = save_doc(store, "Invoice");
    let postit_doc = save_doc(store, "Trip");
    store.apply_tag(&doc, &sap).unwrap();
    store.apply_tag(&postit_doc, &travel).unwrap();
    store.rename_tag(&sap, "SAP").unwrap();
    let ledger = store.create_tag(Some(&billing), "ledger").unwrap();
    store.apply_tag(&doc, &ledger).unwrap();
    // Merging `sap` into `ledger` must re-point the items tagged with `sap`, without touching them.
    store.merge_tag(&sap, &ledger).unwrap();
    (doc, postit_doc)
}

#[test]
fn watermark_follows_the_log_and_derived_rows_match_the_tree() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let (doc, _) = populate(&mut store);
    store.catch_up_index().unwrap();
    assert_eq!(watermark(&store), store.latest_change_seq().unwrap());

    let (paths, taggings) = derived_rows(&store);
    let path_of: Vec<&str> = paths.iter().map(|row| row.2.as_str()).collect();
    assert_eq!(
        path_of.len(),
        3,
        "billing, ledger and travel are active; sap is merged"
    );
    assert!(path_of.contains(&"billing/ledger"));
    // The item tagged with the merged `sap` resolves to `ledger`.
    assert!(taggings.iter().any(|(target, _, tag)| {
        target == &doc
            && paths
                .iter()
                .any(|(id, _, path)| id == tag && path == "billing/ledger")
    }));
    assert!(
        !taggings
            .iter()
            .any(|(_, _, tag)| paths.iter().all(|(id, _, _)| id != tag))
    );
}

#[test]
fn rebuild_from_zero_gives_the_same_derived_rows() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    populate(&mut store);
    store.catch_up_index().unwrap();
    let incremental = derived_rows(&store);

    store.rebuild_index().unwrap();
    assert_eq!(derived_rows(&store), incremental);
    assert_eq!(watermark(&store), store.latest_change_seq().unwrap());
}

#[test]
fn dropped_derived_tables_are_rebuilt_from_zero() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    populate(&mut store);
    store.catch_up_index().unwrap();
    let expected = derived_rows(&store);

    store
        .conn
        .execute_batch("DROP TABLE taggings; DROP TABLE tag_paths;")
        .unwrap();
    store.catch_up_index().unwrap();
    assert_eq!(derived_rows(&store), expected);
}

#[test]
fn incremental_catch_up_after_each_step_matches_a_rebuild() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let parent = store.create_tag(None, "ops").unwrap();
    let doc = save_doc(&mut store, "Runbook");
    store.apply_tag(&doc, &parent).unwrap();
    store.catch_up_index().unwrap();

    // A move of the parent changes the path of its child, which no item's rows name.
    let child = store.create_tag(Some(&parent), "deploys").unwrap();
    store.apply_tag(&doc, &child).unwrap();
    store.catch_up_index().unwrap();
    let archive = store.create_tag(None, "archive").unwrap();
    store.move_tag(&parent, Some(&archive)).unwrap();
    store.catch_up_index().unwrap();
    let incremental = derived_rows(&store);
    assert!(
        incremental
            .0
            .iter()
            .any(|row| row.2 == "archive/ops/deploys")
    );

    store.rebuild_index().unwrap();
    assert_eq!(derived_rows(&store), incremental);
}

#[test]
fn index_version_change_triggers_a_full_rebuild() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    populate(&mut store);
    store.catch_up_index().unwrap();
    let expected = derived_rows(&store);

    store
        .conn
        .execute_batch(
            "INSERT INTO taggings VALUES ('junk', 'doc', 'junk');
             UPDATE meta SET value = '0' WHERE key = 'index_version';",
        )
        .unwrap();
    store.catch_up_index().unwrap();
    assert_eq!(derived_rows(&store), expected);
}

#[test]
fn compaction_keeps_the_index_correct() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let tag = store.create_tag(None, "churn").unwrap();
    let doc = save_doc(&mut store, "Busy");
    store.catch_up_index().unwrap();

    store.apply_tag(&doc, &tag).unwrap();
    // One transaction, one change row per append: the compaction runs once the count passes the
    // threshold. Separate writes would replay the whole doc per write, which is too slow under
    // coverage instrumentation.
    {
        let tx = store.conn.transaction().unwrap();
        let mut tracked = TrackedDoc::loaded(doc.clone(), replay_doc(&tx, &doc).unwrap());
        for i in 0..520 {
            tracked.doc_mut().put(ROOT, "touch", i as i64).unwrap();
            crate::append_changes(&tx, &mut tracked, "doc", &mut Appended::default()).unwrap();
        }
        tx.commit().unwrap();
    }
    let rows: i64 = store
        .conn
        .query_row(
            "SELECT COUNT(*) FROM doc_changes WHERE doc_id = ?1",
            [&doc],
            |row| row.get(0),
        )
        .unwrap();
    assert!(
        rows <= COMPACTION_THRESHOLD + 1,
        "the doc was not compacted: {rows} rows"
    );

    store.catch_up_index().unwrap();
    let incremental = derived_rows(&store);
    assert_eq!(
        incremental.1,
        vec![(doc.clone(), "doc".to_owned(), tag.clone())]
    );
    store.rebuild_index().unwrap();
    assert_eq!(derived_rows(&store), incremental);
}

#[test]
fn a_second_process_sees_writes_after_catching_up() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("s.sqlite3");
    let mut writer = Store::open(&path).unwrap();
    let mut reader = Store::open(&path).unwrap();
    let tag = writer.create_tag(None, "shared").unwrap();
    let doc = save_doc(&mut writer, "Shared");
    writer.apply_tag(&doc, &tag).unwrap();

    // The reader has never indexed anything; its first query catches up on the writer's rows.
    let items = reader.tag_items(&tag).unwrap();
    assert_eq!(items.len(), 1);
    assert_eq!(items[0].target_id, doc);

    writer.remove_tag(&doc, &tag).unwrap();
    assert!(reader.tag_items(&tag).unwrap().is_empty());
}
