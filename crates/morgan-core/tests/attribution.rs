//! Acceptance (#63): agent writes carry their session and turn and a per-session actor id, each
//! turn records the heads it started from and ended at per doc, and all of it survives compaction.

use morgan_core::Store;
use morgan_core::attribution::{
    Attribution, ChangeOrigin, MCP_MESSAGE, TurnRef, session_actor, turn_message, with_attribution,
};
use morgan_core::blocks::BlockType;
use morgan_core::board::NodeKind;

const SESSION: &str = "0198c1a2-7b3d-7c1e-8f00-1234567890ab";

fn store() -> (tempfile::TempDir, Store) {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(&dir.path().join("morgan.sqlite3")).unwrap();
    (dir, store)
}

/// A doc on the default board, and the board's id.
fn new_doc(store: &mut Store) -> (String, String) {
    let mut opened = store.open_default_board().unwrap();
    let (_, doc_id) = opened.create_node(NodeKind::Doc, "", 0.0, 0.0).unwrap();
    store.save(&mut opened).unwrap();
    (doc_id, opened.board.id().to_owned())
}

fn add_block(store: &mut Store, doc_id: &str, text: &str) {
    store
        .edit_doc(doc_id, None, |doc| {
            doc.insert_block(None, BlockType::Paragraph, text)
        })
        .unwrap();
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

#[test]
fn an_agent_edit_carries_its_session_actor_and_turn_message() {
    let (_dir, mut store) = store();
    let (doc_id, _) = new_doc(&mut store);
    add_block(&mut store, &doc_id, "by a person");
    with_attribution(Some(Attribution::session_turn(SESSION, 2)), || {
        add_block(&mut store, &doc_id, "by the agent");
    });

    let changes = store.change_authors(&doc_id).unwrap();
    let agent: Vec<_> = changes
        .iter()
        .filter(|c| c.message.as_deref() == Some(&format!("session:{SESSION} turn:2")))
        .collect();
    assert_eq!(agent.len(), 1);
    assert_eq!(agent[0].actor, hex(&session_actor(SESSION)));
    let others = changes.iter().filter(|c| c.actor != agent[0].actor);
    assert!(
        others.count() >= 1,
        "the person's change keeps another actor"
    );
}

#[test]
fn two_calls_of_one_session_continue_its_actor_sequence() {
    let (_dir, mut store) = store();
    let (doc_id, _) = new_doc(&mut store);
    for text in ["first", "second", "third"] {
        with_attribution(Some(Attribution::session_turn(SESSION, 1)), || {
            add_block(&mut store, &doc_id, text);
        });
    }
    let by_session = store
        .change_authors(&doc_id)
        .unwrap()
        .into_iter()
        .filter(|c| c.actor == hex(&session_actor(SESSION)))
        .count();
    assert_eq!(
        by_session, 3,
        "no change is lost or forked under the shared actor"
    );
    assert_eq!(store.open_doc(&doc_id).unwrap().blocks().len(), 3);
}

#[test]
fn the_process_writer_has_its_own_actor_per_process() {
    let a = Attribution::process("mcp:claude-code");
    let b = Attribution::process("mcp:claude-code");
    assert_ne!(a.actor, b.actor);
    assert_ne!(a.actor, session_actor(SESSION));
    assert_eq!(a.turn, None);
}

#[test]
fn a_turn_records_heads_before_and_after_per_touched_doc() {
    let (_dir, mut store) = store();
    let (doc_id, board_id) = new_doc(&mut store);
    add_block(&mut store, &doc_id, "existing");
    let before_doc = store.open_doc(&doc_id).unwrap().heads();
    let before_board = store.open_board(&board_id).unwrap().board.heads();

    with_attribution(Some(Attribution::session_turn(SESSION, 1)), || {
        add_block(&mut store, &doc_id, "one");
        add_block(&mut store, &doc_id, "two");
        let mut opened = store.open_board(&board_id).unwrap();
        let node = opened.board.nodes()[0].id.clone();
        opened.board.move_node(&node, 5.0, 6.0).unwrap();
        store.save(&mut opened).unwrap();
    });

    let after_doc = store.open_doc(&doc_id).unwrap().heads();
    let after_board = store.open_board(&board_id).unwrap().board.heads();
    let heads = store.turn_heads(SESSION, 1).unwrap();
    let doc = heads.iter().find(|h| h.doc_id == doc_id).unwrap();
    assert_eq!(
        doc.heads_before, before_doc,
        "the first write sets heads_before"
    );
    assert_eq!(doc.heads_after, after_doc, "later writes move heads_after");
    let board = heads.iter().find(|h| h.doc_id == board_id).unwrap();
    assert_eq!(board.heads_before, before_board);
    assert_eq!(board.heads_after, after_board);
    assert_eq!(heads.len(), 2, "only touched docs are recorded");
    assert!(store.turn_heads(SESSION, 2).unwrap().is_empty());
}

#[test]
fn unattributed_writes_record_no_turn() {
    let (_dir, mut store) = store();
    let (doc_id, _) = new_doc(&mut store);
    add_block(&mut store, &doc_id, "by a person");
    assert!(store.turn_heads(SESSION, 1).unwrap().is_empty());
    assert!(
        store
            .change_authors(&doc_id)
            .unwrap()
            .iter()
            .all(|c| c.message.is_none())
    );
}

#[test]
fn attribution_survives_compaction_into_a_snapshot() {
    let (_dir, mut store) = store();
    let (doc_id, _) = new_doc(&mut store);
    with_attribution(Some(Attribution::session_turn(SESSION, 1)), || {
        add_block(&mut store, &doc_id, "agent");
    });
    let recorded = store.turn_heads(SESSION, 1).unwrap();
    // Push the doc past the compaction threshold (500 rows): 500 person deltas written in one
    // SQLite transaction from a separate replica, then one more write that compacts.
    let mut replica =
        automerge::AutoCommit::load(&store.open_doc(&doc_id).unwrap().tracked_mut().save_full())
            .unwrap();
    let conn = rusqlite::Connection::open(store.path()).unwrap();
    let blocks = automerge::ReadDoc::get(&replica, automerge::ROOT, "blocks")
        .unwrap()
        .unwrap()
        .1;
    for i in 0..500 {
        let before = replica.get_heads();
        automerge::transaction::Transactable::put(&mut replica, &blocks, format!("k{i}"), i)
            .unwrap();
        conn.execute(
            "INSERT INTO doc_changes (doc_id, bytes) VALUES (?1, ?2)",
            rusqlite::params![doc_id, replica.save_after(&before)],
        )
        .unwrap();
    }
    drop(conn);
    add_block(&mut store, &doc_id, "triggers compaction");
    let rows: i64 = rusqlite::Connection::open(store.path())
        .unwrap()
        .query_row(
            "SELECT count(*) FROM doc_changes WHERE doc_id = ?1",
            [&doc_id],
            |r| r.get(0),
        )
        .unwrap();
    assert!(rows < 100, "the log was compacted ({rows} rows left)");

    let agent_changes = store
        .change_authors(&doc_id)
        .unwrap()
        .into_iter()
        .filter(|c| c.message.as_deref() == Some(&format!("session:{SESSION} turn:1")))
        .count();
    assert_eq!(
        agent_changes, 1,
        "actor and message are part of the change, not the row"
    );
    assert_eq!(
        store.turn_heads(SESSION, 1).unwrap(),
        recorded,
        "the heads are still valid"
    );
}

/// The origin is read back from the same messages the writers use, so a new writer cannot be
/// mistaken for a person by conflict detection without this test noticing.
#[test]
fn a_change_message_reads_back_as_its_origin() {
    assert_eq!(
        ChangeOrigin::of(Some(&turn_message(SESSION, 3))),
        ChangeOrigin::Session(TurnRef {
            session_id: SESSION.to_owned(),
            turn: 3
        })
    );
    assert_eq!(
        ChangeOrigin::of(Some(&Attribution::session_turn(SESSION, 1).message)),
        ChangeOrigin::Session(TurnRef {
            session_id: SESSION.to_owned(),
            turn: 1
        })
    );
    assert_eq!(ChangeOrigin::of(Some(MCP_MESSAGE)), ChangeOrigin::Process);
    assert_eq!(
        ChangeOrigin::of(Some("session:broken")),
        ChangeOrigin::Process
    );
    assert_eq!(ChangeOrigin::of(None), ChangeOrigin::Person);
    assert_eq!(ChangeOrigin::of(Some("Rename board")), ChangeOrigin::Person);
    assert!(ChangeOrigin::of(Some(MCP_MESSAGE)).is_agent());
    assert!(!ChangeOrigin::Person.is_agent());
    assert_eq!(ChangeOrigin::Process.session(), None);
}
