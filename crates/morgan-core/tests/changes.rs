//! Acceptance (#64, #65): what an agent turn changed, read block by block from its recorded heads;
//! who is writing right now; and blocks a person and an agent both changed within a short window.

use morgan_core::Store;
use morgan_core::attribution::{Attribution, with_attribution};
use morgan_core::blocks::BlockType;
use morgan_core::board::{NodeKind, OpenedBoard};
use morgan_core::changes::{ChangeKind, Edit};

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

#[test]
fn a_turn_lists_added_edited_moved_and_removed_blocks() {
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
                doc.archive_block(&third)?;
                doc.insert_block(Some(&first), BlockType::Paragraph, "Check the warehouse")
            })
            .unwrap();
    });
    let changes = f.store.turn_changes(SESSION, 1).unwrap();
    assert_eq!(changes.items.len(), 1);
    let item = &changes.items[0];
    assert_eq!(
        (item.doc_id.as_str(), item.kind.as_str()),
        (f.doc_id.as_str(), "doc")
    );
    assert_eq!(item.title, "Launch checklist");
    assert_eq!(item.placements.len(), 1);
    assert_eq!(item.placements[0].node_id, f.node_id);
    let find = |id: &str, change: ChangeKind| {
        item.edits.iter().find(|edit| {
            matches!(edit, Edit::Block { block_id, change: c, .. } if block_id == id && *c == change)
        })
    };
    let Some(Edit::Block { before, after, .. }) = find(&first, ChangeKind::Edited) else {
        panic!("first block not edited: {:?}", item.edits)
    };
    assert_eq!(before.as_deref(), Some("Order stock"));
    assert_eq!(after.as_deref(), Some("Order stock today"));
    assert!(find(&second, ChangeKind::Moved).is_some());
    assert!(find(&third, ChangeKind::Removed).is_some());
    let added = item
        .edits
        .iter()
        .filter(|edit| matches!(edit, Edit::Block { change: ChangeKind::Added, after: Some(text), .. } if text == "Check the warehouse"))
        .count();
    assert_eq!(added, 1);
}

#[test]
fn a_turn_lists_board_edits_and_later_edits_by_others_are_not_in_it() {
    let mut f = fixture();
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
    // A person moves the node afterwards: not part of the turn.
    let mut opened = f.store.open_board(&f.board_id).unwrap();
    opened.board.move_node(&f.node_id, 999.0, 999.0).unwrap();
    f.store.save(&mut opened).unwrap();

    let changes = f.store.turn_changes(SESSION, 2).unwrap();
    let board = changes
        .items
        .iter()
        .find(|item| item.kind == "board")
        .unwrap();
    let moved = board.edits.iter().find_map(|edit| match edit {
        Edit::Node {
            change: ChangeKind::Moved,
            from,
            to,
            ..
        } => Some((*from, *to)),
        _ => None,
    });
    assert_eq!(moved, Some((Some((0.0, 0.0)), Some((120.0, 40.0)))));
    assert!(board.edits.iter().any(|e| matches!(e, Edit::Node { change: ChangeKind::Added, node_kind, .. } if node_kind == "postit")));
    assert!(board.edits.iter().any(|e| matches!(e, Edit::Connection { change: ChangeKind::Added, label: Some(l), .. } if l == "depends on")));
}

#[test]
fn sessions_list_the_turns_that_edited_something_newest_first() {
    let mut f = fixture();
    for turn in [1, 3] {
        agent(turn, || {
            f.store
                .edit_doc(&f.doc_id, None, |doc| {
                    doc.insert_block(None, BlockType::Paragraph, "x")
                })
                .unwrap();
        });
    }
    let turns = f.store.session_turns(SESSION).unwrap();
    assert_eq!(turns.iter().map(|t| t.turn).collect::<Vec<_>>(), [3, 1]);
    assert!(f.store.session_turns("nobody").unwrap().is_empty());
}

#[test]
fn an_agent_write_marks_the_blocks_it_touched_for_a_few_seconds() {
    let mut f = fixture();
    let target = f.blocks[1].clone();
    f.store
        .edit_doc(&f.doc_id, None, |doc| {
            doc.replace_text(&f.blocks[0], 0, 0, "person: ")
        })
        .unwrap();
    assert!(
        f.store.active_writers().unwrap().is_empty(),
        "a person's write marks nothing"
    );
    agent(1, || {
        f.store
            .edit_doc(&f.doc_id, None, |doc| {
                doc.replace_text(&target, 0, 0, "agent: ")
            })
            .unwrap();
    });
    let writers = f.store.active_writers().unwrap();
    assert_eq!(writers.len(), 1);
    assert_eq!(writers[0].target_id, target);
    assert_eq!(writers[0].writer_name, "Ledger retry");
    assert_eq!(writers[0].doc_id, f.doc_id);
}

#[test]
fn an_agent_and_a_person_on_one_block_within_the_window_are_a_conflict() {
    let mut f = fixture();
    let block = f.blocks[0].clone();
    f.store
        .edit_doc(&f.doc_id, None, |doc| {
            doc.replace_text(&block, 0, 11, "Order stock now")
        })
        .unwrap();
    agent(1, || {
        f.store
            .edit_doc(&f.doc_id, None, |doc| {
                doc.replace_text(&block, 0, 15, "Order 40 units")
            })
            .unwrap();
    });
    // Other blocks edited by one writer only are fine.
    f.store
        .edit_doc(&f.doc_id, None, |doc| {
            doc.replace_text(&f.blocks[2], 0, 0, "x")
        })
        .unwrap();

    let conflicts = f.store.doc_conflicts(&f.doc_id).unwrap();
    assert_eq!(conflicts.len(), 1, "{conflicts:?}");
    let c = &conflicts[0];
    assert_eq!(c.block_id, block);
    assert_eq!(c.session_id.as_deref(), Some(SESSION));
    assert_eq!(c.person, "Order stock now");
    assert_eq!(c.agent, "Order 40 units");
    assert_eq!(c.current, "Order 40 units");
    assert_eq!(c.before, "Order stock now");

    f.store.dismiss_conflict(&f.doc_id, &c.id).unwrap();
    assert!(f.store.doc_conflicts(&f.doc_id).unwrap().is_empty());
}

/// Writing a block is not changing it: a person who just added a block, or a document of them, and
/// an agent that edits it a few seconds later never disagreed about any earlier text (#68).
#[test]
fn an_agent_editing_a_block_a_person_just_created_is_no_conflict() {
    let mut f = fixture();
    let (block, other) = (f.blocks[0].clone(), f.blocks[1].clone());
    agent(1, || {
        f.store
            .edit_doc(&f.doc_id, None, |doc| {
                doc.replace_text(&block, 11, 11, " (agent)")
            })
            .unwrap();
    });
    // The person keeps typing in another block meanwhile.
    f.store
        .edit_doc(&f.doc_id, None, |doc| doc.replace_text(&other, 12, 12, "!"))
        .unwrap();
    assert!(
        f.store.doc_conflicts(&f.doc_id).unwrap().is_empty(),
        "{:?}",
        f.store.doc_conflicts(&f.doc_id).unwrap()
    );

    // The same goes the other way: a person editing the block an agent just added.
    let added = agent(1, || {
        f.store
            .edit_doc(&f.doc_id, None, |doc| {
                doc.insert_block(Some(&other), BlockType::Paragraph, "Check gift notes")
            })
            .unwrap()
            .0
    });
    f.store
        .edit_doc(&f.doc_id, None, |doc| {
            doc.replace_text(&added, 16, 16, " today")
        })
        .unwrap();
    assert!(f.store.doc_conflicts(&f.doc_id).unwrap().is_empty());
}

#[test]
fn keep_both_keeps_the_persons_block_and_adds_the_agents_below_it() {
    let mut f = fixture();
    let block = f.blocks[0].clone();
    f.store
        .edit_doc(&f.doc_id, None, |doc| {
            doc.replace_text(&block, 0, 11, "Order stock now")
        })
        .unwrap();
    agent(1, || {
        f.store
            .edit_doc(&f.doc_id, None, |doc| {
                doc.replace_text(&block, 0, 15, "Order 40 units")
            })
            .unwrap();
    });
    let id = f.store.doc_conflicts(&f.doc_id).unwrap()[0].id.clone();
    f.store.keep_both(&f.doc_id, &id).unwrap();

    let blocks = f.store.open_doc(&f.doc_id).unwrap().blocks();
    let texts: Vec<&str> = blocks.iter().map(|b| b.text.as_str()).collect();
    assert_eq!(texts[..2], ["Order stock now", "Order 40 units"]);
    assert_eq!(
        blocks[1].attrs.get("author"),
        Some(&morgan_core::blocks::Attr::Str("Agent".into()))
    );
    assert!(
        f.store.doc_conflicts(&f.doc_id).unwrap().is_empty(),
        "resolved for good"
    );
    assert!(f.store.keep_both(&f.doc_id, &id).is_err());
}

#[test]
fn a_turn_lists_todo_items_and_reverting_it_keeps_a_persons_tick() {
    let mut f = fixture();
    let mut opened = f.store.open_default_board().unwrap();
    let (_, todo) = opened
        .create_node(NodeKind::Todo, "Shop launch", 400.0, 0.0)
        .unwrap();
    f.store.save(&mut opened).unwrap();
    let (stock, _) = f
        .store
        .edit_todo(&todo, None, |list| list.add_todo_item(None, "Order stock"))
        .unwrap();
    let (agent_item, _) = agent(4, || {
        f.store
            .edit_todo(&todo, None, |list| {
                list.set_todo_checked(&stock, true)?;
                list.add_todo_item(Some(&stock), "Print labels")
            })
            .unwrap()
    });
    let changes = f.store.turn_changes(SESSION, 4).unwrap();
    let item = changes.items.iter().find(|i| i.kind == "todo").unwrap();
    let lines: Vec<(&ChangeKind, Option<&str>)> = item
        .edits
        .iter()
        .filter_map(|e| match e {
            Edit::Block {
                change,
                after,
                block_type,
                ..
            } if block_type == "todo_item" => Some((change, after.as_deref())),
            _ => None,
        })
        .collect();
    assert!(
        lines.contains(&(&ChangeKind::Edited, Some("[x] Order stock"))),
        "{lines:?}"
    );
    assert!(
        lines.contains(&(&ChangeKind::Added, Some("[ ] Print labels"))),
        "{lines:?}"
    );

    // A person adds an item after the agent's turn; reverting the turn leaves it alone.
    f.store
        .edit_todo(&todo, None, |list| {
            list.add_todo_item(Some(&agent_item), "Call courier")
        })
        .unwrap();
    f.store.revert_turn(SESSION, 4).unwrap();
    let list = f.store.open_todo(&todo).unwrap();
    let texts: Vec<_> = list
        .todo_items()
        .into_iter()
        .map(|i| (i.text, i.checked))
        .collect();
    assert_eq!(
        texts,
        [
            ("Order stock".to_owned(), false),
            ("Call courier".to_owned(), false)
        ]
    );
}
