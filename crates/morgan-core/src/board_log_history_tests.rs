//! Board history (#154): batches newest first with writer and summary, paging, reading a past
//! version, and restoring one as a new, undoable batch.

use serde_json::{Value, json};

use crate::attribution::{Attribution, MCP_MESSAGE, with_attribution};
use crate::board_log::{HistoryPage, OpInput};
use crate::{Error, Store};

const BOARD: &str = "0198c1a2-0000-7000-8000-0000000000d1";

fn open_store(dir: &tempfile::TempDir) -> Store {
    Store::open(&dir.path().join("s.sqlite3")).unwrap()
}

fn op(id: &str, record_type: &str, set: Value) -> OpInput {
    OpInput {
        record_id: id.to_owned(),
        record_type: record_type.to_owned(),
        set: set.as_object().unwrap().clone(),
    }
}

fn shape(id: &str, x: i64) -> OpInput {
    op(
        id,
        "shape",
        json!({ "type": "shape", "x": x, "y": 0, "w": 100, "h": 80 }),
    )
}

fn note(id: &str) -> OpInput {
    op(
        id,
        "node",
        json!({ "type": "node", "kind": "postit", "content_id": format!("c-{id}"),
                "x": 0, "y": 200, "w": 180, "h": 150, "mode": "minimized" }),
    )
}

fn moved(id: &str, record_type: &str, x: i64) -> OpInput {
    op(id, record_type, json!({ "x": x, "y": 10 }))
}

fn write(store: &mut Store, scope: Option<Attribution>, ops: Vec<OpInput>) -> i64 {
    with_attribution(scope, || {
        store
            .write_board_ops(BOARD, &crate::board::new_id(), &ops)
            .unwrap()
            .seq_last
    })
}

fn title(store: &mut Store, text: &str) -> i64 {
    write(
        store,
        None,
        vec![op(
            BOARD,
            "board",
            json!({ "type": "board", "title": text }),
        )],
    )
}

fn history(store: &Store) -> HistoryPage {
    store.board_history(BOARD, None, None).unwrap()
}

fn summaries(page: &HistoryPage) -> Vec<(String, String)> {
    page.entries
        .iter()
        .map(|e| (e.writer.name.clone(), e.summary.clone()))
        .collect()
}

#[test]
fn lists_batches_newest_first_with_writer_and_summary() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    title(&mut store, "Summer sale launch");
    let session = store.create_session("Librarian", json!({})).unwrap().id;
    let turn = Attribution::session_turn(&session, 1).with_writer("Librarian");
    write(&mut store, Some(turn), vec![shape("s1", 0), shape("s2", 0)]);
    write(&mut store, None, vec![note("n1")]);
    let mcp = Attribution::process(MCP_MESSAGE);
    write(
        &mut store,
        Some(mcp),
        vec![moved("s1", "shape", 5), moved("n1", "node", 9)],
    );

    let page = history(&store);
    assert_eq!(
        summaries(&page),
        [
            ("Claude Code", "moved 2 items"),
            ("You", "added 1 note"),
            ("Librarian", "added 2 shapes"),
            ("You", "created the board"),
        ]
        .map(|(w, s)| (w.to_owned(), s.to_owned()))
    );
    let agent = &page.entries[2];
    assert_eq!(agent.writer.kind, "agent");
    assert_eq!(agent.writer.session_id.as_deref(), Some(session.as_str()));
    assert_eq!(agent.writer.turn, Some(1));
    assert_eq!(agent.ops, 2);
    assert_eq!(agent.seq_last, agent.seq_first + 1);
    assert_eq!(page.entries[0].writer.kind, "agent");
    assert_eq!(page.entries[1].writer.kind, "person");
    assert_eq!(page.next_before, None);
}

/// Each batch the summary test writes, after the board and its first two items, with the summary
/// it should get.
fn summary_cases() -> Vec<(Vec<OpInput>, &'static str)> {
    let board = |set: Value| vec![op(BOARD, "board", set)];
    vec![
        (
            vec![op("s1", "shape", json!({ "w": 140 }))],
            "resized 1 shape",
        ),
        (
            vec![op("s1", "shape", json!({ "locked": true }))],
            "edited 1 shape",
        ),
        (
            vec![op("n1", "node", json!({ "archived_at": 5 }))],
            "removed 1 note",
        ),
        (
            vec![op("n1", "node", json!({ "archived_at": null }))],
            "restored 1 note",
        ),
        (vec![moved("n1", "node", 3)], "moved 1 note"),
        (
            board(json!({ "title": "Sale v2" })),
            "renamed the board to “Sale v2”",
        ),
        (board(json!({ "pinned": true })), "pinned the board"),
        (
            board(json!({ "tag_ids": ["t"] })),
            "changed the board's tags",
        ),
        (board(json!({ "archived_at": 1 })), "archived the board"),
        (
            board(json!({ "archived_at": null })),
            "unarchived the board",
        ),
        (board(json!({ "pinned": false })), "unpinned the board"),
        (board(json!({ "locked": true })), "changed the board"),
        (
            vec![
                moved("s1", "shape", 1),
                op("n1", "node", json!({ "archived_at": 7 })),
            ],
            "changed 2 items",
        ),
    ]
}

#[test]
fn summarizes_each_kind_of_batch() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    title(&mut store, "Summer sale launch");
    write(&mut store, None, vec![shape("s1", 0), note("n1")]);
    let cases = summary_cases();
    let mut expected = vec!["created the board", "added 2 items"];
    for (ops, summary) in cases {
        write(&mut store, None, ops);
        expected.push(summary);
    }
    let page = history(&store);
    let got: Vec<&str> = page
        .entries
        .iter()
        .rev()
        .map(|e| e.summary.as_str())
        .collect();
    assert_eq!(got, expected);
}

#[test]
fn pages_with_before_and_limit() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    title(&mut store, "Summer sale launch");
    for n in 0..4 {
        write(&mut store, None, vec![shape(&format!("s{n}"), n)]);
    }
    let first = store.board_history(BOARD, Some(2), None).unwrap();
    assert_eq!(first.entries.len(), 2);
    let before = first.next_before.unwrap();
    assert_eq!(before, first.entries[1].seq_first);
    let second = store.board_history(BOARD, Some(2), Some(before)).unwrap();
    assert_eq!(second.entries.len(), 2);
    let third = store
        .board_history(BOARD, Some(2), second.next_before)
        .unwrap();
    assert_eq!(summaries(&third).len(), 1);
    assert_eq!(third.next_before, None);
    let all = store.board_history(BOARD, Some(0), None).unwrap();
    assert_eq!(all.entries.len(), 1, "a limit under one reads one batch");
}

#[test]
fn history_of_a_board_without_ops_is_missing() {
    let dir = tempfile::tempdir().unwrap();
    let store = open_store(&dir);
    assert!(matches!(
        store.board_history(BOARD, None, None),
        Err(Error::DocMissing(_))
    ));
}

#[test]
fn reads_items_and_board_record_at_a_past_seq() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    title(&mut store, "Summer sale launch");
    let then = write(&mut store, None, vec![shape("s1", 0)]);
    write(
        &mut store,
        None,
        vec![shape("s2", 0), moved("s1", "shape", 50)],
    );
    title(&mut store, "Sale v2");
    let area = crate::board_log::region::Area::All;
    let past = store.read_items_at(BOARD, &area, Some(then)).unwrap();
    assert_eq!(past.len(), 1);
    assert_eq!(past[0].1["x"], json!(0));
    assert_eq!(store.read_items(BOARD, &area).unwrap().len(), 2);
    let record = store.board_record_at(BOARD, Some(then)).unwrap().unwrap();
    assert_eq!(record["title"], json!("Summer sale launch"));
    assert_eq!(store.board_record_at("missing", None).unwrap(), None);
}

#[test]
fn restore_writes_one_new_batch_that_puts_fields_back() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    title(&mut store, "Summer sale launch");
    let then = write(&mut store, None, vec![shape("s1", 0), note("n1")]);
    write(
        &mut store,
        None,
        vec![
            moved("s1", "shape", 90),
            op("s1", "shape", json!({ "rotation": 15 })),
            op("n1", "node", json!({ "archived_at": 3 })),
            shape("s2", 400),
        ],
    );
    title(&mut store, "Sale v2");
    let ops_before = store.board_ops_since(BOARD, 0).unwrap().len();

    let range = store.restore_board_version(BOARD, then).unwrap().unwrap();

    let state = store.board_state(BOARD, None, true).unwrap();
    assert_eq!(state["s1"]["x"], json!(0));
    assert_eq!(state["s1"]["y"], json!(0));
    assert!(!state["s1"].contains_key("rotation"));
    assert!(!state["n1"].contains_key("archived_at"));
    assert!(
        state["s2"].contains_key("archived_at"),
        "a later record is archived, not deleted"
    );
    assert_eq!(state[BOARD]["title"], json!("Summer sale launch"));
    let ops = store.board_ops_since(BOARD, 0).unwrap();
    assert_eq!(ops.len() - ops_before, 4, "one op per changed record");
    assert!(
        ops[..ops_before].iter().all(|op| op.seq < range.seq_first),
        "nothing rewritten"
    );
    let newest = &history(&store).entries[0];
    assert_eq!(newest.summary, "restored an earlier version");
    assert_eq!(newest.writer.name, "You");
    assert_eq!(newest.ops, 4);
    assert_eq!(
        store.restore_board_version(BOARD, then).unwrap(),
        None,
        "a board that matches the version needs no batch"
    );
}

#[test]
fn restore_is_undone_by_its_own_inverse() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    title(&mut store, "Summer sale launch");
    let then = write(&mut store, None, vec![shape("s1", 0)]);
    write(&mut store, None, vec![moved("s1", "shape", 70)]);
    let range = store.restore_board_version(BOARD, then).unwrap().unwrap();
    let restore = store.board_ops_since(BOARD, range.seq_first - 1).unwrap();
    let undo: Vec<OpInput> = restore
        .iter()
        .map(|op| OpInput {
            record_id: op.record_id.clone(),
            record_type: op.record_type.clone(),
            set: op.prev.clone(),
        })
        .collect();
    write(&mut store, None, undo);
    let state = store.board_state(BOARD, None, true).unwrap();
    assert_eq!(state["s1"]["x"], json!(70));
}

#[test]
fn restore_by_an_agent_is_attributed_to_it() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let then = title(&mut store, "Summer sale launch");
    write(&mut store, None, vec![shape("s1", 0)]);
    with_attribution(Some(Attribution::process(MCP_MESSAGE)), || {
        store.restore_board_version(BOARD, then).unwrap().unwrap()
    });
    let newest = &history(&store).entries[0];
    assert_eq!(newest.writer.name, "Claude Code");
    assert_eq!(newest.summary, "removed 1 shape");
}

#[test]
fn restore_refuses_a_seq_outside_the_log_and_an_unknown_board() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let then = title(&mut store, "Summer sale launch");
    for seq in [0, then + 100] {
        assert!(matches!(
            store.restore_board_version(BOARD, seq),
            Err(Error::InvalidBoardEdit(_))
        ));
    }
    assert!(matches!(
        store.restore_board_version("missing", then),
        Err(Error::DocMissing(_))
    ));
}

#[test]
fn names_imports_reverts_and_unnamed_writers() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    title(&mut store, "Summer sale launch");
    let untitled = crate::attribution::Attribution::session_turn("no-such-session", 2);
    write(&mut store, Some(untitled), vec![shape("s1", 0)]);
    let other = Attribution::process("mcp:cursor");
    write(&mut store, Some(other), vec![moved("s1", "shape", 4)]);
    let bare = Attribution::process("mcp:");
    write(&mut store, Some(bare), vec![moved("s1", "shape", 8)]);
    let names: Vec<String> = history(&store)
        .entries
        .iter()
        .map(|e| e.writer.name.clone())
        .collect();
    assert_eq!(names, ["Agent", "cursor", "Agent", "You"]);
}

#[test]
fn names_a_revert_as_the_person_reverting_a_turn() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    title(&mut store, "Summer sale launch");
    let session = store.create_session("Librarian", json!({})).unwrap().id;
    let turn = Attribution::session_turn(&session, 1).with_writer("Librarian");
    write(&mut store, Some(turn), vec![shape("s1", 0)]);
    store.revert_turn(&session, 1).unwrap();
    let newest = &history(&store).entries[0];
    assert_eq!(
        (newest.writer.name.as_str(), newest.summary.as_str()),
        ("You", "reverted an agent turn")
    );
}

#[test]
fn the_launch_board_starts_with_its_first_batch() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let board = store.open_default_board().unwrap().board.id().to_owned();
    assert!(store.migrate_board(&board).unwrap());
    let page = store.board_history(&board, None, None).unwrap();
    let first = page.entries.last().unwrap();
    assert_eq!(first.writer.kind, "import");
    assert_eq!(first.writer.name, "Morgan");
    assert_eq!(first.summary, "imported the board");
}
