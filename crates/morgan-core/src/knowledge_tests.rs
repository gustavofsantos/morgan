use automerge::{ROOT, transaction::Transactable};

use super::*;
use crate::board::{Board, NodeKind, OpenedBoard};
use crate::knowledge::{KnowledgeItem, KnowledgeQuery, PlacementFilter};

fn open_store(dir: &tempfile::TempDir) -> Store {
    Store::open(&dir.path().join("s.sqlite3")).unwrap()
}

/// A saved board with one node per `(kind, text)`. Returns (board id, content ids).
fn save_board(store: &mut Store, nodes: &[(NodeKind, &str)]) -> (String, Vec<String>) {
    let mut opened = OpenedBoard {
        board: Board::create("Summer sale launch").unwrap(),
        contents: Default::default(),
    };
    let ids = nodes
        .iter()
        .enumerate()
        .map(|(i, (kind, text))| {
            opened
                .create_node(*kind, text, i as f64 * 400.0, 0.0)
                .unwrap()
                .1
        })
        .collect();
    let board_id = opened.board.id().to_owned();
    store.save(&mut opened).unwrap();
    (board_id, ids)
}

fn ids(items: &[KnowledgeItem]) -> Vec<&str> {
    let mut ids: Vec<&str> = items.iter().map(|item| item.content_id.as_str()).collect();
    ids.sort();
    ids
}

fn sorted(mut ids: Vec<&str>) -> Vec<&str> {
    ids.sort();
    ids
}

#[test]
fn lists_every_active_item_with_tags_and_placements() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let (board, items) = save_board(
        &mut store,
        &[
            (NodeKind::Doc, "Launch checklist"),
            (NodeKind::PostIt, "gift wrap"),
        ],
    );
    let tag = store.create_tag(None, "ops").unwrap();
    store.apply_tag(&items[0], &tag).unwrap();

    let all = store.knowledge(&KnowledgeQuery::default()).unwrap();
    assert_eq!(ids(&all), sorted(vec![&items[0], &items[1]]));
    let plan = all.iter().find(|item| item.content_id == items[0]).unwrap();
    assert_eq!(plan.kind, "doc");
    assert_eq!(plan.title, "Launch checklist");
    assert_eq!(plan.tags.len(), 1);
    assert_eq!(plan.tags[0].path, "ops");
    assert_eq!(plan.placements.len(), 1);
    assert_eq!(plan.placements[0].board_id, board);
    let idea = all.iter().find(|item| item.content_id == items[1]).unwrap();
    assert!(idea.tags.is_empty());
}

#[test]
fn filters_by_tag_subtree_and_requires_every_tag() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let (_, items) = save_board(
        &mut store,
        &[
            (NodeKind::Doc, "A"),
            (NodeKind::Doc, "B"),
            (NodeKind::Doc, "C"),
        ],
    );
    let catalog = store.create_tag(None, "catalog").unwrap();
    let sku = store.create_tag(Some(&catalog), "sku").unwrap();
    let urgent = store.create_tag(None, "urgent").unwrap();
    store.apply_tag(&items[0], &sku).unwrap();
    store.apply_tag(&items[1], &catalog).unwrap();
    store.apply_tag(&items[1], &urgent).unwrap();

    let query = |tag_ids: Vec<String>| KnowledgeQuery {
        tag_ids,
        ..Default::default()
    };
    let by_catalog = store.knowledge(&query(vec![catalog.clone()])).unwrap();
    assert_eq!(ids(&by_catalog), sorted(vec![&items[0], &items[1]]));
    let by_sku = store.knowledge(&query(vec![sku.clone()])).unwrap();
    assert_eq!(ids(&by_sku), [items[0].as_str()]);
    let both = store
        .knowledge(&query(vec![catalog.clone(), urgent.clone()]))
        .unwrap();
    assert_eq!(ids(&both), [items[1].as_str()]);

    // A merged tag resolves to its target.
    store.merge_tag(&urgent, &sku).unwrap();
    let merged = store.knowledge(&query(vec![urgent])).unwrap();
    assert_eq!(ids(&merged), sorted(vec![&items[0], &items[1]]));

    let missing = store.knowledge(&query(vec!["nope".to_owned()]));
    assert!(matches!(missing, Err(Error::InvalidTag(_))));
}

#[test]
fn filters_by_kind_text_and_limit() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let (_, items) = save_board(
        &mut store,
        &[
            (NodeKind::Doc, "Orders checklist"),
            (NodeKind::PostIt, "orders to pack"),
            (NodeKind::Doc, "Glossary"),
        ],
    );

    let postits = store
        .knowledge(&KnowledgeQuery {
            kind: Some(NodeKind::PostIt),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(ids(&postits), [items[1].as_str()]);

    let orders = store
        .knowledge(&KnowledgeQuery {
            text: Some("orde".to_owned()),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(ids(&orders), sorted(vec![&items[0], &items[1]]));

    let orders_docs = store
        .knowledge(&KnowledgeQuery {
            text: Some("orders".to_owned()),
            kind: Some(NodeKind::Doc),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(ids(&orders_docs), [items[0].as_str()]);

    let blank = store
        .knowledge(&KnowledgeQuery {
            text: Some("  ".to_owned()),
            limit: Some(2),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(blank.len(), 2, "blank text is no filter; the limit applies");
}

#[test]
fn filters_by_placement_and_archive_state() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let (board, items) = save_board(
        &mut store,
        &[
            (NodeKind::Doc, "Returns policy"),
            (NodeKind::Doc, "Product descriptions"),
        ],
    );
    let (other, _) = save_board(&mut store, &[(NodeKind::Doc, "Checkout steps")]);
    // Archive the node of "Product descriptions", so it sits on no board.
    store
        .edit_board(&board, |b| {
            let node = b
                .nodes()
                .into_iter()
                .find(|node| node.content_id == items[1])
                .unwrap()
                .id;
            let doc = b.tracked_mut().doc_mut();
            let nodes = crate::board::map_at(doc, &ROOT, "nodes")?;
            let entry = crate::board::map_at(doc, &nodes, &node)?;
            doc.put(&entry, "archived_at", 1)?;
            Ok(())
        })
        .unwrap();

    let on_board = store
        .knowledge(&KnowledgeQuery {
            placement: PlacementFilter::OnBoard(board.clone()),
            ..Default::default()
        })
        .unwrap();
    assert_eq!(ids(&on_board), [items[0].as_str()]);
    let unplaced = store
        .knowledge(&KnowledgeQuery {
            placement: PlacementFilter::Unplaced,
            ..Default::default()
        })
        .unwrap();
    assert_eq!(ids(&unplaced), [items[1].as_str()]);
    assert_eq!(
        store
            .knowledge(&KnowledgeQuery {
                placement: PlacementFilter::OnBoard(other),
                ..Default::default()
            })
            .unwrap()
            .len(),
        1
    );

    store
        .edit_doc(&items[0], None, |content| {
            content
                .tracked_mut()
                .doc_mut()
                .put(ROOT, "archived_at", 7)?;
            Ok(())
        })
        .unwrap();
    let active = store.knowledge(&KnowledgeQuery::default()).unwrap();
    assert!(!active.iter().any(|item| item.content_id == items[0]));
    let archived = store
        .knowledge(&KnowledgeQuery {
            archived: true,
            ..Default::default()
        })
        .unwrap();
    assert_eq!(ids(&archived), [items[0].as_str()]);
    assert_eq!(archived[0].archived_at, Some(7));
}
