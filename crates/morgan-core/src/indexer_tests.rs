use super::*;
use crate::board::{Board, NodeKind, OpenedBoard, TrackedDoc};
use crate::indexer::meta;
use automerge::{ROOT, transaction::Transactable};

type TagPathRow = (String, Option<String>, String);
type TaggingRow = (String, String, String);
type LibraryRow = (String, String, String, i64, Option<i64>);
type PlacementRow = (String, String, String);
/// `(content_id, title, body)`, keyed by content id because rowids depend on indexing order.
type SearchRow = (String, String, String);
type DerivedRows = (
    Vec<TagPathRow>,
    Vec<TaggingRow>,
    Vec<LibraryRow>,
    Vec<PlacementRow>,
    Vec<SearchRow>,
);

fn open_store(dir: &tempfile::TempDir) -> Store {
    Store::open(&dir.path().join("s.sqlite3")).unwrap()
}

/// A doc on a fresh board, saved. Returns its content id.
fn save_doc(store: &mut Store, title: &str) -> String {
    let mut opened = OpenedBoard {
        board: Board::create("Summer sale launch").unwrap(),
        contents: Default::default(),
    };
    let (_, content_id) = opened.create_node(NodeKind::Doc, title, 0.0, 0.0).unwrap();
    store.save(&mut opened).unwrap();
    content_id
}

/// The derived rows, in a fixed order, as the indexer left them.
fn derived_rows(store: &Store) -> DerivedRows {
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
    let library = query_rows(
        store,
        "SELECT content_id, kind, title, updated_at, archived_at FROM library ORDER BY content_id",
        |row| {
            Ok((
                row.get(0)?,
                row.get(1)?,
                row.get(2)?,
                row.get(3)?,
                row.get(4)?,
            ))
        },
    );
    let placements = query_rows(
        store,
        "SELECT content_id, board_id, node_id FROM placements ORDER BY board_id, node_id",
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
    );
    let search = query_rows(
        store,
        "SELECT l.content_id, s.title, s.body FROM search s JOIN library l ON l.rowid = s.rowid
         ORDER BY l.content_id",
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
    );
    let search_count: i64 = store
        .conn
        .query_row("SELECT COUNT(*) FROM search", [], |row| row.get(0))
        .unwrap();
    assert_eq!(
        search_count as usize,
        search.len(),
        "a search row has no library row"
    );
    (paths, taggings, library, placements, search)
}

fn query_rows<T>(
    store: &Store,
    sql: &str,
    read: impl FnMut(&rusqlite::Row<'_>) -> rusqlite::Result<T>,
) -> Vec<T> {
    let mut statement = store.conn.prepare(sql).unwrap();
    statement
        .query_map([], read)
        .unwrap()
        .map(|row| row.unwrap())
        .collect()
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
    let catalog = store.create_tag(None, "catalog").unwrap();
    let sku = store.create_tag(Some(&catalog), "sku").unwrap();
    let packing = store.create_tag(None, "packing").unwrap();
    let doc = save_doc(store, "Shipment");
    let postit_doc = save_doc(store, "Gift boxes");
    store.apply_tag(&doc, &sku).unwrap();
    store.apply_tag(&postit_doc, &packing).unwrap();
    store.rename_tag(&sku, "SKU").unwrap();
    let orders = store.create_tag(Some(&catalog), "orders").unwrap();
    store.apply_tag(&doc, &orders).unwrap();
    // Merging `sku` into `orders` must re-point the items tagged with `sku`, without touching them.
    store.merge_tag(&sku, &orders).unwrap();
    (doc, postit_doc)
}

#[test]
fn watermark_follows_the_log_and_derived_rows_match_the_tree() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let (doc, _) = populate(&mut store);
    store.catch_up_index().unwrap();
    assert_eq!(watermark(&store), store.latest_change_seq().unwrap());

    let (paths, taggings, ..) = derived_rows(&store);
    let path_of: Vec<&str> = paths.iter().map(|row| row.2.as_str()).collect();
    assert_eq!(
        path_of.len(),
        3,
        "catalog, orders and packing are active; sku is merged"
    );
    assert!(path_of.contains(&"catalog/orders"));
    // The item tagged with the merged `sku` resolves to `orders`.
    assert!(taggings.iter().any(|(target, _, tag)| {
        target == &doc
            && paths
                .iter()
                .any(|(id, _, path)| id == tag && path == "catalog/orders")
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
        .execute_batch("DROP TABLE taggings; DROP TABLE tag_paths; DROP TABLE search;")
        .unwrap();
    store.catch_up_index().unwrap();
    assert_eq!(derived_rows(&store), expected);
}

#[test]
fn incremental_catch_up_after_each_step_matches_a_rebuild() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let parent = store.create_tag(None, "ops").unwrap();
    let doc = save_doc(&mut store, "Returns policy");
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
    let doc = save_doc(&mut store, "Launch checklist");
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
    let doc = save_doc(&mut writer, "Checkout steps");
    writer.apply_tag(&doc, &tag).unwrap();

    // The reader has never indexed anything; its first query catches up on the writer's rows.
    let items = reader.tag_items(&tag).unwrap();
    assert_eq!(items.len(), 1);
    assert_eq!(items[0].target_id, doc);

    writer.remove_tag(&doc, &tag).unwrap();
    assert!(reader.tag_items(&tag).unwrap().is_empty());
}
