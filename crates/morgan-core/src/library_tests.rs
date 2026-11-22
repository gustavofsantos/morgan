use std::time::{Duration, Instant};

use automerge::{ROOT, transaction::Transactable};

use super::*;
use crate::blocks::BlockType;
use crate::board::{Board, Content, NodeKind, OpenedBoard, map_at};
use crate::library::LibraryItem;

fn open_store(dir: &tempfile::TempDir) -> Store {
    Store::open(&dir.path().join("s.sqlite3")).unwrap()
}

/// A saved board holding one node of `kind`. Returns (board id, node id, content id).
fn save_board_with(store: &mut Store, kind: NodeKind, text: &str) -> (String, String, String) {
    let mut opened = OpenedBoard {
        board: Board::create("Summer sale launch").unwrap(),
        contents: Default::default(),
    };
    let (node_id, content_id) = opened.create_node(kind, text, 0.0, 0.0).unwrap();
    let board_id = opened.board.id().to_owned();
    store.save(&mut opened).unwrap();
    (board_id, node_id, content_id)
}

fn add_paragraph(store: &mut Store, doc_id: &str, text: &str) -> String {
    store
        .edit_doc(doc_id, None, |content| {
            content.insert_block(None, BlockType::Paragraph, text)
        })
        .unwrap()
        .0
}

fn ids(items: &[LibraryItem]) -> Vec<&str> {
    items.iter().map(|item| item.content_id.as_str()).collect()
}

#[test]
fn library_lists_docs_and_post_its_with_title_kind_and_change_time() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let (_, _, doc) = save_board_with(&mut store, NodeKind::Doc, "Shipment runbook");
    let (_, _, postit) = save_board_with(
        &mut store,
        NodeKind::PostIt,
        "call the courier\nabout the late parcels",
    );

    let items = store.library().unwrap();
    assert_eq!(items.len(), 2, "boards are not library items");
    let doc_item = items.iter().find(|item| item.content_id == doc).unwrap();
    assert_eq!(doc_item.kind, "doc");
    assert_eq!(doc_item.title, "Shipment runbook");
    assert!(doc_item.updated_at > 0);
    assert_eq!(doc_item.archived_at, None);
    let postit_item = items.iter().find(|item| item.content_id == postit).unwrap();
    assert_eq!(postit_item.kind, "postit");
    assert_eq!(postit_item.title, "call the courier");
}

#[test]
fn search_matches_title_body_and_table_cells_by_word_prefix_ignoring_accents() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let (_, _, doc) = save_board_with(&mut store, NodeKind::Doc, "Coleção de verão");
    add_paragraph(&mut store, &doc, "Discuss the SKU orders migration");
    let (_, _, table_doc) = save_board_with(&mut store, NodeKind::Doc, "Suppliers");
    store
        .edit_doc(&table_doc, None, |content| {
            let table = content.insert_block(None, BlockType::Table, "")?;
            let column = content.add_table_column(&table)?;
            let row = content.insert_table_row(&table, None)?;
            content.replace_table_cell(&table, &row, &column, 0, 0, "Northwind Ceramics")
        })
        .unwrap();
    let (_, _, postit) = save_board_with(&mut store, NodeKind::PostIt, "todo\nrestock orders");

    assert_eq!(ids(&store.search("colecao", 10).unwrap()), [doc.as_str()]);
    assert_eq!(ids(&store.search("COLEÇ", 10).unwrap()), [doc.as_str()]);
    assert_eq!(ids(&store.search("migra", 10).unwrap()), [doc.as_str()]);
    assert_eq!(
        ids(&store.search("northwind", 10).unwrap()),
        [table_doc.as_str()]
    );
    assert_eq!(
        ids(&store.search("restock", 10).unwrap()),
        [postit.as_str()]
    );
    // Every word must match.
    assert_eq!(
        ids(&store.search("orders sku", 10).unwrap()),
        [doc.as_str()]
    );
    let both = store.search("orders", 10).unwrap();
    assert_eq!(both.len(), 2);
    assert_eq!(store.search("orders", 1).unwrap().len(), 1);
}

#[test]
fn a_title_match_ranks_above_a_body_match() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let (_, _, body) = save_board_with(&mut store, NodeKind::Doc, "Launch checklist");
    add_paragraph(&mut store, &body, "the promo calendar for next year");
    let (_, _, title) = save_board_with(&mut store, NodeKind::Doc, "Promo");

    assert_eq!(
        ids(&store.search("promo", 10).unwrap()),
        [title.as_str(), body.as_str()]
    );
}

#[test]
fn search_reads_query_syntax_as_plain_text() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let (_, _, doc) = save_board_with(&mut store, NodeKind::Doc, "a:b \"quoted\" -x AND NOT");

    for query in [
        "foo\"",
        "\"",
        "-x",
        "a:b",
        "AND",
        "NOT",
        "OR",
        "*",
        "(",
        "title:x",
        "^a",
        "NEAR(a b)",
    ] {
        store
            .search(query, 10)
            .unwrap_or_else(|err| panic!("query {query:?} failed: {err}"));
    }
    assert_eq!(
        ids(&store.search("\"quoted\"", 10).unwrap()),
        [doc.as_str()]
    );
    assert_eq!(ids(&store.search("AND NOT", 10).unwrap()), [doc.as_str()]);
    assert!(store.search("", 10).unwrap().is_empty());
    assert!(store.search("   ", 10).unwrap().is_empty());
}

#[test]
fn an_edit_replaces_the_old_text_in_search() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let (_, _, doc) = save_board_with(&mut store, NodeKind::Doc, "Launch checklist");
    let block = add_paragraph(&mut store, &doc, "draft");
    assert_eq!(store.search("draft", 10).unwrap().len(), 1);

    store
        .edit_doc(&doc, None, |content| {
            content.replace_text(&block, 0, 5, "final")
        })
        .unwrap();
    assert!(store.search("draft", 10).unwrap().is_empty());
    assert_eq!(ids(&store.search("final", 10).unwrap()), [doc.as_str()]);

    store
        .edit_doc(&doc, None, |content| content.archive_block(&block))
        .unwrap();
    assert!(store.search("final", 10).unwrap().is_empty());
}

#[test]
fn archiving_a_doc_sets_archived_at_and_keeps_it_searchable() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let (_, _, doc) = save_board_with(&mut store, NodeKind::Doc, "Old launch checklist");

    store
        .edit_doc(&doc, None, |content| {
            content
                .tracked_mut()
                .doc_mut()
                .put(ROOT, "archived_at", 42)?;
            Ok(())
        })
        .unwrap();
    let hits = store.search("old", 10).unwrap();
    assert_eq!(hits.len(), 1);
    assert_eq!(hits[0].archived_at, Some(42));
}

#[test]
fn placements_follow_nodes_across_boards() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let (board, node, doc) = save_board_with(&mut store, NodeKind::Doc, "Checkout steps");
    let copy = store.duplicate_board(&board).unwrap();

    let placements = store.placements_of(&doc).unwrap();
    let boards: Vec<&str> = placements.iter().map(|p| p.board_id.as_str()).collect();
    assert_eq!(boards, [board.as_str(), copy.id.as_str()]);
    assert_eq!(placements[0].node_id, node);

    store
        .edit_board(&board, |b| {
            let doc = b.tracked_mut().doc_mut();
            let nodes = map_at(doc, &ROOT, "nodes")?;
            let entry = map_at(doc, &nodes, &node)?;
            doc.put(&entry, "archived_at", 1)?;
            Ok(())
        })
        .unwrap();
    let placements = store.placements_of(&doc).unwrap();
    assert_eq!(placements.len(), 1);
    assert_eq!(placements[0].board_id, copy.id);
    // Archiving a node never removes the content from the library.
    assert!(
        store
            .library()
            .unwrap()
            .iter()
            .any(|item| item.content_id == doc)
    );
}

#[test]
fn a_promoted_post_it_becomes_a_doc_and_keeps_its_placements() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let (board, _, postit) =
        save_board_with(&mut store, NodeKind::PostIt, "Gift wrap\nmore detail");
    assert_eq!(store.search("gift", 10).unwrap()[0].kind, "postit");

    store.promote_postit(&postit).unwrap();
    let hits = store.search("detail", 10).unwrap();
    assert_eq!(ids(&hits), [postit.as_str()]);
    assert_eq!(hits[0].kind, "doc");
    assert_eq!(hits[0].title, "Gift wrap");
    let placements = store.placements_of(&postit).unwrap();
    assert_eq!(placements.len(), 1);
    assert_eq!(placements[0].board_id, board);
}

#[test]
fn a_tag_change_and_a_doc_edit_in_one_catch_up_both_land() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let (_, _, doc) = save_board_with(&mut store, NodeKind::Doc, "Returns policy");
    store.catch_up_index().unwrap();

    let tag = store.create_tag(None, "ops").unwrap();
    store.apply_tag(&doc, &tag).unwrap();
    add_paragraph(&mut store, &doc, "refund the courier fee");
    // Tag creation runs its own catch-up; make sure the pending rows mix a tags change too.
    store.rename_tag(&tag, "operations").unwrap();
    add_paragraph(&mut store, &doc, "then email Tomás");

    assert_eq!(
        ids(&store.search("tomás courier", 10).unwrap()),
        [doc.as_str()]
    );
    assert_eq!(store.tag_items(&tag).unwrap()[0].target_id, doc);
}

#[test]
fn a_second_process_finds_new_writes() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("s.sqlite3");
    let mut writer = Store::open(&path).unwrap();
    let mut reader = Store::open(&path).unwrap();
    assert!(reader.search("hello", 10).unwrap().is_empty());

    let (_, _, doc) = save_board_with(&mut writer, NodeKind::Doc, "Hello from Maya");
    assert_eq!(ids(&reader.search("hello", 10).unwrap()), [doc.as_str()]);
}

/// Target from ⌘K: under 50 ms on a library of a few thousand docs. The bound here is loose so
/// coverage instrumentation does not make it flaky; release timings go in the issue.
#[test]
fn search_over_thousands_of_docs_is_fast() {
    const DOCS: usize = 3000;
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let words = [
        "orders", "shipment", "packing", "promo", "returns", "pricing", "supplier",
    ];
    // Content docs stored straight into the log in one transaction: placing thousands of nodes on
    // a board is quadratic and far too slow for a test.
    {
        let tx = store.conn.transaction().unwrap();
        let mut appended = crate::Appended::default();
        for i in 0..DOCS {
            let title = format!("{} note {i}", words[i % words.len()]);
            let mut content = Content::create(NodeKind::Doc, &title).unwrap();
            let body = format!(
                "Paragraph about {} and {} with some filler text number {i}",
                words[(i + 1) % words.len()],
                words[(i + 3) % words.len()]
            );
            content
                .insert_block(None, BlockType::Paragraph, &body)
                .unwrap();
            crate::append_changes(&tx, content.tracked_mut(), "doc", &mut appended).unwrap();
        }
        tx.commit().unwrap();
    }
    store.catch_up_index().unwrap();

    let mut slowest = Duration::ZERO;
    for query in ["orders", "ship", "promo pricing", "note 2999", "nothing"] {
        let started = Instant::now();
        let hits = store.search(query, 50).unwrap();
        slowest = slowest.max(started.elapsed());
        if query != "nothing" {
            assert!(!hits.is_empty(), "{query} found nothing");
        }
    }
    eprintln!("slowest search over {DOCS} docs: {slowest:?}");
    assert!(
        slowest < Duration::from_millis(250),
        "slowest search took {slowest:?}"
    );
}

#[test]
fn placing_content_adds_a_node_for_the_same_doc_and_edits_show_on_both_boards() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let (first, _, doc) = save_board_with(&mut store, NodeKind::Doc, "Shared checklist");
    let second = store
        .create_board("Checkout redesign")
        .unwrap()
        .board
        .id()
        .to_owned();

    let placed = store.place_content(&second, &doc, None).unwrap();
    assert_eq!(placed.kind, NodeKind::Doc);
    assert_eq!(
        (placed.x, placed.y),
        (0.0, 0.0),
        "an empty board puts it at the origin"
    );
    let opened = store.open_board(&second).unwrap();
    let node = opened
        .board
        .nodes()
        .into_iter()
        .find(|node| node.id == placed.node_id)
        .unwrap();
    assert_eq!(
        node.content_id, doc,
        "a node for the same content, never a copy"
    );
    assert_eq!(store.library().unwrap().len(), 1);

    add_paragraph(&mut store, &doc, "edited once");
    for board in [&first, &second] {
        let opened = store.open_board(board).unwrap();
        let content = &opened.contents[&doc];
        assert_eq!(content.blocks()[0].text, "edited once");
    }
    assert_eq!(store.placements_of(&doc).unwrap().len(), 2);
    assert_eq!(
        store.board_counts().unwrap(),
        vec![crate::library::BoardCount {
            content_id: doc.clone(),
            boards: 2
        }]
    );

    // A second placement goes right of the first, level with it.
    let again = store.place_content(&second, &doc, None).unwrap();
    assert_eq!((again.x, again.y), (node.w + 40.0, 0.0));
    let counts = store.board_counts().unwrap();
    assert_eq!(counts[0].boards, 2, "boards are counted once");
    let at = store
        .place_content(&second, &doc, Some((5.0, -3.0)))
        .unwrap();
    assert_eq!((at.x, at.y), (5.0, -3.0));
}

#[test]
fn placing_refuses_notes_and_bad_targets_and_archiving_a_doc_node_keeps_the_doc() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let (board, _, postit) = save_board_with(&mut store, NodeKind::PostIt, "idea");
    let (_, _, doc) = save_board_with(&mut store, NodeKind::Doc, "Checkout steps");
    let other = store
        .create_board("Peak season retro")
        .unwrap()
        .board
        .id()
        .to_owned();

    assert!(matches!(
        store.place_content("nope", &doc, None),
        Err(Error::DocMissing(_))
    ));
    assert!(matches!(
        store.place_content(&other, "nope", None),
        Err(Error::DocMissing(_))
    ));
    assert!(
        store.place_content(&other, &board, None).is_err(),
        "a board is not content"
    );
    assert!(matches!(
        store.place_content(&other, &doc, Some((f64::NAN, 0.0))),
        Err(Error::InvalidBoardEdit(_))
    ));
    // A note lives on one board.
    let refused = store.place_content(&other, &postit, None).unwrap_err();
    assert!(refused.to_string().contains("note"), "{refused}");
    // Once promoted, it is a document and can be placed.
    store.promote_postit(&postit).unwrap();
    assert_eq!(
        store.place_content(&other, &postit, None).unwrap().kind,
        NodeKind::Doc
    );

    let placed = store.place_content(&other, &doc, None).unwrap();
    store
        .edit_board(&other, |b| {
            let doc = b.tracked_mut().doc_mut();
            let nodes = map_at(doc, &ROOT, "nodes")?;
            let entry = map_at(doc, &nodes, &placed.node_id)?;
            doc.put(&entry, "archived_at", 1)?;
            Ok(())
        })
        .unwrap();
    let item = store
        .library()
        .unwrap()
        .into_iter()
        .find(|item| item.content_id == doc)
        .unwrap();
    assert_eq!(
        item.archived_at, None,
        "removing a document from a board never archives the document"
    );
    let counts = store.board_counts().unwrap();
    assert_eq!(
        counts
            .iter()
            .find(|count| count.content_id == doc)
            .unwrap()
            .boards,
        1
    );
}
