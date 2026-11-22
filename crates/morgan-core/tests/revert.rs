//! Acceptance (#66): reverting an agent turn undoes its changes, keeps later edits by people, skips
//! and reports items edited since, and is itself an ordinary change.

use morgan_core::Store;
use morgan_core::attribution::{Attribution, with_attribution};
use morgan_core::blocks::BlockType;
use morgan_core::board::{NodeKind, OpenedBoard};

const SESSION: &str = "0198c1a2-7b3d-7c1e-8f00-1234567890ab";

fn agent<T>(turn: i64, f: impl FnOnce() -> T) -> T {
    with_attribution(
        Some(Attribution::session_turn(SESSION, turn).with_writer("Ledger retry")),
        f,
    )
}

struct Fixture {
    _dir: tempfile::TempDir,
    store: Store,
    board_id: String,
    doc_id: String,
    node_id: String,
    blocks: Vec<String>,
}

/// A board with one document of three paragraphs, written by a person.
fn fixture() -> Fixture {
    let dir = tempfile::tempdir().unwrap();
    let mut store = Store::open(&dir.path().join("morgan.sqlite3")).unwrap();
    let mut opened: OpenedBoard = store.open_default_board().unwrap();
    let (node_id, doc_id) = opened
        .create_node(NodeKind::Doc, "Launch checklist", 0.0, 0.0)
        .unwrap();
    store.save(&mut opened).unwrap();
    let mut blocks = Vec::new();
    for text in ["Order stock", "Print labels", "Email partners"] {
        let after = blocks.last().cloned();
        let (id, _) = store
            .edit_doc(&doc_id, None, |doc| {
                doc.insert_block(after.as_deref(), BlockType::Paragraph, text)
            })
            .unwrap();
        blocks.push(id);
    }
    Fixture {
        board_id: opened.board.id().to_owned(),
        _dir: dir,
        store,
        doc_id,
        node_id,
        blocks,
    }
}

fn texts(f: &Fixture) -> Vec<String> {
    f.store
        .open_doc(&f.doc_id)
        .unwrap()
        .blocks()
        .into_iter()
        .map(|block| block.text)
        .collect()
}

fn person_edit(f: &mut Fixture, id: &str, text: &str) {
    let len = f
        .store
        .open_doc(&f.doc_id)
        .unwrap()
        .blocks()
        .iter()
        .find(|b| b.id == id)
        .unwrap()
        .text
        .chars()
        .count();
    f.store
        .edit_doc(&f.doc_id, None, |doc| doc.replace_text(id, 0, len, text))
        .unwrap();
}

#[test]
fn reverting_a_turn_undoes_it_and_keeps_later_human_edits() {
    let mut f = fixture();
    let (first, second, third) = (
        f.blocks[0].clone(),
        f.blocks[1].clone(),
        f.blocks[2].clone(),
    );
    agent(1, || {
        f.store
            .edit_doc(&f.doc_id, None, |doc| {
                doc.replace_text(&first, 0, 11, "Order stock today")?;
                doc.move_block(&second, Some(&third))?;
                doc.insert_block(Some(&first), BlockType::Paragraph, "Check the warehouse")
            })
            .unwrap();
    });
    person_edit(&mut f, &third, "Email partners now");

    let report = f.store.revert_turn(SESSION, 1).unwrap();
    assert!(report.skipped.is_empty(), "{report:?}");
    let doc = f.store.open_doc(&f.doc_id).unwrap();
    let order: Vec<String> = doc.blocks().into_iter().map(|b| b.text).collect();
    assert_eq!(order, ["Order stock", "Print labels", "Email partners now"]);
    assert_eq!(report.reverted.len(), 3);
}

#[test]
fn a_block_edited_after_the_agent_is_skipped_and_reported() {
    let mut f = fixture();
    let (first, second) = (f.blocks[0].clone(), f.blocks[1].clone());
    agent(1, || {
        f.store
            .edit_doc(&f.doc_id, None, |doc| {
                doc.replace_text(&first, 0, 11, "Order stock today")?;
                doc.replace_text(&second, 0, 12, "Print posters")
            })
            .unwrap();
    });
    person_edit(&mut f, &first, "Order stock, then call");

    let report = f.store.revert_turn(SESSION, 1).unwrap();
    assert_eq!(report.skipped.len(), 1);
    assert_eq!(report.skipped[0].target, "block");
    assert_eq!(report.skipped[0].target_id, first);
    assert_eq!(report.reverted.len(), 1);
    assert_eq!(
        texts(&f),
        ["Order stock, then call", "Print labels", "Email partners"]
    );
}

#[test]
fn reverting_twice_changes_nothing_more() {
    let mut f = fixture();
    let first = f.blocks[0].clone();
    agent(1, || {
        f.store
            .edit_doc(&f.doc_id, None, |doc| {
                doc.replace_text(&first, 0, 11, "Order more")
            })
            .unwrap();
    });
    f.store.revert_turn(SESSION, 1).unwrap();
    let again = f.store.revert_turn(SESSION, 1).unwrap();
    assert!(
        again.reverted.is_empty() && again.skipped.is_empty(),
        "{again:?}"
    );
    assert_eq!(texts(&f), ["Order stock", "Print labels", "Email partners"]);
}

#[test]
fn the_revert_is_a_normal_change_that_is_not_an_agent_edit() {
    let mut f = fixture();
    let first = f.blocks[0].clone();
    agent(1, || {
        f.store
            .edit_doc(&f.doc_id, None, |doc| {
                doc.replace_text(&first, 0, 11, "Order more")
            })
            .unwrap();
    });
    f.store.revert_turn(SESSION, 1).unwrap();
    let last = f.store.change_authors(&f.doc_id).unwrap().pop().unwrap();
    assert_eq!(
        last.message.as_deref(),
        Some(format!("revert session:{SESSION} turn:1").as_str())
    );
}

#[test]
fn a_turn_that_changed_nothing_cannot_be_reverted() {
    let mut f = fixture();
    assert!(f.store.revert_turn(SESSION, 7).is_err());
}

#[test]
fn reverting_board_edits_moves_the_node_back_and_archives_what_the_turn_added() {
    let mut f = fixture();
    let mut opened = f.store.open_board(&f.board_id).unwrap();
    let (other, _) = opened
        .create_node(NodeKind::PostIt, "Elsewhere", 500.0, 500.0)
        .unwrap();
    f.store.save(&mut opened).unwrap();
    agent(2, || {
        let mut opened = f.store.open_board(&f.board_id).unwrap();
        opened.board.move_node(&f.node_id, 120.0, 40.0).unwrap();
        let (note, _) = opened
            .create_node(NodeKind::PostIt, "Check stock", 300.0, 0.0)
            .unwrap();
        opened
            .board
            .add_connection(&f.node_id, &note, Some("depends on"))
            .unwrap();
        f.store.save(&mut opened).unwrap();
    });
    let mut opened = f.store.open_board(&f.board_id).unwrap();
    opened.board.move_node(&other, 600.0, 600.0).unwrap();
    f.store.save(&mut opened).unwrap();

    let report = f.store.revert_turn(SESSION, 2).unwrap();
    assert!(report.skipped.is_empty(), "{report:?}");
    let board = f.store.open_board(&f.board_id).unwrap().board;
    let nodes = board.nodes();
    let at = |id: &str| nodes.iter().find(|n| n.id == id).map(|n| (n.x, n.y));
    assert_eq!(at(&f.node_id), Some((0.0, 0.0)));
    assert_eq!(at(&other), Some((600.0, 600.0)));
    assert!(
        report
            .reverted
            .iter()
            .any(|r| r.target == "node" && at(&r.target_id).is_none()),
        "the note the turn added is archived"
    );
    assert!(board.connections().is_empty());
}

#[test]
fn a_node_moved_after_the_agent_is_skipped() {
    let mut f = fixture();
    agent(2, || {
        let mut opened = f.store.open_board(&f.board_id).unwrap();
        opened.board.move_node(&f.node_id, 120.0, 40.0).unwrap();
        f.store.save(&mut opened).unwrap();
    });
    let mut opened = f.store.open_board(&f.board_id).unwrap();
    opened.board.move_node(&f.node_id, 999.0, 999.0).unwrap();
    f.store.save(&mut opened).unwrap();

    let report = f.store.revert_turn(SESSION, 2).unwrap();
    assert_eq!(report.skipped.len(), 1);
    assert_eq!(report.skipped[0].target, "node");
    let nodes = f.store.open_board(&f.board_id).unwrap().board.nodes();
    let node = nodes.iter().find(|n| n.id == f.node_id).unwrap();
    assert_eq!((node.x, node.y), (999.0, 999.0));
}
