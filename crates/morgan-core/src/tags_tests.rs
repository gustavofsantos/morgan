use super::*;
use crate::board::{Board, NodeKind, OpenedBoard};
use crate::tags::TagNode;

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

/// Changes stored for one doc. Used to show that a write touched only some docs.
fn change_count(store: &Store, doc_id: &str) -> i64 {
    store
        .conn
        .query_row(
            "SELECT COUNT(*) FROM doc_changes WHERE doc_id = ?1",
            [doc_id],
            |row| row.get(0),
        )
        .unwrap()
}

fn invalid_tag(result: Result<impl std::fmt::Debug>) -> String {
    match result {
        Err(Error::InvalidTag(message)) => message,
        other => panic!("expected an invalid tag, got {other:?}"),
    }
}

fn names(nodes: &[TagNode]) -> Vec<&str> {
    nodes.iter().map(|node| node.name.as_str()).collect()
}

#[test]
fn names_are_trimmed_and_cannot_be_empty_or_contain_a_slash() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    assert!(invalid_tag(store.create_tag(None, "   ")).contains("empty"));
    assert!(invalid_tag(store.create_tag(None, "a/b")).contains("'/'"));
    let id = store.create_tag(None, "  catalog  ").unwrap();
    let tree = store.tag_tree().unwrap();
    assert_eq!(tree[0].id, id);
    assert_eq!(tree[0].name, "catalog");
    assert_eq!(tree[0].path, "catalog");
}

#[test]
fn sibling_names_are_unique_case_insensitively_but_cousins_may_repeat() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let catalog = store.create_tag(None, "Catalog").unwrap();
    let packing = store.create_tag(None, "packing").unwrap();
    store.create_tag(Some(&catalog), "SKU").unwrap();
    assert!(invalid_tag(store.create_tag(None, "catalog")).contains("already exists"));
    assert!(invalid_tag(store.create_tag(Some(&catalog), "sku")).contains("already exists"));
    // The same name under another parent is a different tag.
    store.create_tag(Some(&packing), "sku").unwrap();
}

#[test]
fn an_archived_sibling_does_not_block_its_name() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let old = store.create_tag(None, "old").unwrap();
    store.archive_tag(&old).unwrap();
    store.create_tag(None, "Old").unwrap();
}

#[test]
fn rename_changes_paths_below_it_and_touches_no_item() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let catalog = store.create_tag(None, "catalog").unwrap();
    let sku = store.create_tag(Some(&catalog), "sku").unwrap();
    let doc = save_doc(&mut store, "Shipment");
    store.apply_tag(&doc, &sku).unwrap();
    let before = change_count(&store, &doc);

    store.rename_tag(&catalog, "fulfilment").unwrap();

    assert_eq!(
        change_count(&store, &doc),
        before,
        "the item's CRDT must not change"
    );
    let items = store.tag_items(&sku).unwrap();
    assert_eq!(items.len(), 1);
    let tags = store.tags_of(&doc).unwrap();
    assert_eq!(tags[0].path, "fulfilment/sku");
}

#[test]
fn move_reparents_and_rejects_cycles_and_sibling_clashes() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let ops = store.create_tag(None, "ops").unwrap();
    let deploys = store.create_tag(Some(&ops), "deploys").unwrap();
    let archive = store.create_tag(None, "archive").unwrap();

    assert!(invalid_tag(store.move_tag(&ops, Some(&ops))).contains("itself"));
    assert!(invalid_tag(store.move_tag(&ops, Some(&deploys))).contains("descendant"));
    assert!(invalid_tag(store.move_tag(&ops, Some("missing"))).contains("missing"));

    let clash = store.create_tag(Some(&archive), "deploys").unwrap();
    assert!(invalid_tag(store.move_tag(&deploys, Some(&archive))).contains("already exists"));
    store.archive_tag(&clash).unwrap();

    store.move_tag(&deploys, Some(&archive)).unwrap();
    store.move_tag(&deploys, None).unwrap();
    let tree = store.tag_tree().unwrap();
    assert_eq!(names(&tree), vec!["archive", "deploys", "ops"]);
}

#[test]
fn archive_hides_the_subtree_and_its_items_but_keeps_their_tag_ids() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let parent = store.create_tag(None, "spring-sale").unwrap();
    let child = store.create_tag(Some(&parent), "notes").unwrap();
    let doc = save_doc(&mut store, "Launch checklist");
    store.apply_tag(&doc, &child).unwrap();

    store.archive_tag(&parent).unwrap();
    store.archive_tag(&parent).unwrap();

    assert!(store.tag_tree().unwrap().is_empty());
    assert!(store.tags_of(&doc).unwrap().is_empty());
    assert!(invalid_tag(store.tag_items(&child)).contains("archived"));
    assert!(invalid_tag(store.apply_tag(&doc, &child).map(|_| ())).contains("archived"));
    // The item still lists the tag id; removing it is allowed even when archived.
    store.remove_tag(&doc, &child).unwrap();
}

#[test]
fn merge_is_an_alias_that_items_follow_without_being_rewritten() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let sku = store.create_tag(None, "sku").unwrap();
    let orders = store.create_tag(None, "orders").unwrap();
    let doc = save_doc(&mut store, "Orders review");
    store.apply_tag(&doc, &sku).unwrap();
    let before = change_count(&store, &doc);

    store.merge_tag(&sku, &orders).unwrap();

    assert_eq!(change_count(&store, &doc), before);
    let tags = store.tags_of(&doc).unwrap();
    assert_eq!(tags.len(), 1);
    assert_eq!(tags[0].id, orders);
    let items = store.tag_items(&sku).unwrap();
    assert_eq!(
        items[0].target_id, doc,
        "a merged tag still answers queries"
    );
    assert!(invalid_tag(store.apply_tag(&doc, &sku).map(|_| ())).contains("archived"));
}

#[test]
fn merge_refuses_self_archived_targets_and_tags_with_active_children() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let parent = store.create_tag(None, "a").unwrap();
    let target = store.create_tag(None, "b").unwrap();
    store.create_tag(Some(&parent), "child").unwrap();

    assert!(invalid_tag(store.merge_tag(&parent, &parent)).contains("itself"));
    assert!(invalid_tag(store.merge_tag(&parent, &target)).contains("children"));
    store.archive_tag(&target).unwrap();
    let other = store.create_tag(None, "c").unwrap();
    assert!(invalid_tag(store.merge_tag(&other, &target)).contains("archived"));
}

#[test]
fn applying_is_idempotent_and_removing_clears_the_tag() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let tag = store.create_tag(None, "urgent").unwrap();
    let board_doc = {
        let mut opened = OpenedBoard {
            board: Board::create("Summer sale launch").unwrap(),
            contents: Default::default(),
        };
        let board_id = opened.board.id().to_owned();
        store.save(&mut opened).unwrap();
        board_id
    };
    let post_it = {
        let mut opened = OpenedBoard {
            board: Board::create("Summer sale launch").unwrap(),
            contents: Default::default(),
        };
        let (_, content_id) = opened
            .create_node(NodeKind::PostIt, "call", 0.0, 0.0)
            .unwrap();
        store.save(&mut opened).unwrap();
        content_id
    };

    store.apply_tag(&board_doc, &tag).unwrap();
    store.apply_tag(&board_doc, &tag).unwrap();
    store.apply_tag(&post_it, &tag).unwrap();
    assert_eq!(store.tag_items(&tag).unwrap().len(), 2);
    let tree = store.tag_tree().unwrap();
    assert_eq!((tree[0].count, tree[0].total), (2, 2));

    store.remove_tag(&board_doc, &tag).unwrap();
    store.remove_tag(&board_doc, &tag).unwrap();
    let items = store.tag_items(&tag).unwrap();
    assert_eq!(items.len(), 1);
    assert_eq!(items[0].target_kind, "postit");
    assert_eq!(items[0].title, "call");
}

#[test]
fn only_boards_docs_and_post_its_take_tags() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let tag = store.create_tag(None, "x").unwrap();
    let tags_doc = store
        .conn
        .query_row("SELECT value FROM meta WHERE key = 'tags_doc'", [], |row| {
            row.get::<_, String>(0)
        })
        .unwrap();
    assert!(invalid_tag(store.apply_tag(&tags_doc, &tag)).contains("not a board"));
    assert!(invalid_tag(store.apply_tag("missing", &tag)).contains("not a board"));
}

#[test]
fn a_parent_rolls_up_items_of_its_descendants_once_each() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let catalog = store.create_tag(None, "catalog").unwrap();
    let sku = store.create_tag(Some(&catalog), "sku").unwrap();
    let orders = store.create_tag(Some(&sku), "orders").unwrap();
    let both = save_doc(&mut store, "Returns policy");
    let deep = save_doc(&mut store, "Glossary");
    store.apply_tag(&both, &catalog).unwrap();
    store.apply_tag(&both, &sku).unwrap();
    store.apply_tag(&deep, &orders).unwrap();

    let tree = store.tag_tree().unwrap();
    let catalog_node = &tree[0];
    assert_eq!(catalog_node.path, "catalog");
    assert_eq!((catalog_node.count, catalog_node.total), (1, 2));
    let sku_node = &catalog_node.children[0];
    assert_eq!(sku_node.path, "catalog/sku");
    assert_eq!((sku_node.count, sku_node.total), (1, 2));
    assert_eq!(sku_node.children[0].total, 1);

    let filtered = store.tag_items(&catalog).unwrap();
    let mut ids: Vec<&str> = filtered
        .iter()
        .map(|item| item.target_id.as_str())
        .collect();
    ids.sort();
    let mut expected = vec![both.as_str(), deep.as_str()];
    expected.sort();
    assert_eq!(ids, expected);
}

#[test]
fn tag_ids_for_paths_create_missing_segments_only_when_asked() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let missing = invalid_tag(store.tag_id_for_path("orders/returns", false));
    assert!(missing.contains("no tag at"));

    let returns = store.tag_id_for_path("orders/returns", true).unwrap();
    assert_eq!(
        store.tag_id_for_path("ORDERS/Returns", false).unwrap(),
        returns
    );
    let again = store.tag_id_for_path("orders/returns", true).unwrap();
    assert_eq!(again, returns, "an existing path is reused, not duplicated");
    let tree = store.tag_tree().unwrap();
    assert_eq!(names(&tree), vec!["orders"]);
    assert_eq!(tree[0].children.len(), 1);
    assert!(invalid_tag(store.tag_id_for_path("orders//returns", true)).contains("empty"));
}

#[test]
fn tree_order_is_by_name_ignoring_case() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    store.create_tag(None, "bowls").unwrap();
    store.create_tag(None, "Aprons").unwrap();
    store.create_tag(None, "candles").unwrap();
    assert_eq!(
        names(&store.tag_tree().unwrap()),
        vec!["Aprons", "bowls", "candles"]
    );
}

#[test]
fn tags_tree_and_items_are_empty_on_a_new_store() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    assert!(store.tag_tree().unwrap().is_empty());
    assert!(invalid_tag(store.tag_items("nope")).contains("missing"));
    assert!(store.tags_of("nope").unwrap().is_empty());
}
