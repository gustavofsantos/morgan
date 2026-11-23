//! Attribution, Changes and Revert turn on the board op log (#149).

use serde_json::{Value, json};

use crate::Store;
use crate::attribution::{Attribution, with_attribution};
use crate::board_log::OpInput;
use crate::changes::{Aspect, ChangeKind, Edit};

const SESSION: &str = "0198c1a2-0000-7000-8000-0000000000c1";
const BOARD: &str = "0198c1a2-0000-7000-8000-0000000000b1";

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

fn node(id: &str, x: f64) -> OpInput {
    op(
        id,
        "node",
        json!({ "type": "node", "kind": "session", "content_id": format!("c-{id}"),
                "x": x, "y": 0, "w": 180, "h": 150, "z": "a0", "mode": "minimized" }),
    )
}

/// Writes one batch as the person, or as turn `turn` of the session when given.
fn write(store: &mut Store, turn: Option<i64>, ops: Vec<OpInput>) {
    let scope = turn.map(|turn| Attribution::session_turn(SESSION, turn).with_writer("Ledger"));
    with_attribution(scope, || {
        store
            .write_board_ops(BOARD, &crate::board::new_id(), &ops)
            .unwrap()
    });
}

/// "Summer sale launch" with two post-its, a shape and a connector, written by the person.
fn board(store: &mut Store) {
    write(
        store,
        None,
        vec![
            op(
                BOARD,
                "board",
                json!({ "type": "board", "title": "Summer sale launch" }),
            ),
            node("a", 0.0),
            node("b", 300.0),
            op(
                "s",
                "shape",
                json!({ "type": "shape", "x": 0, "y": 400, "w": 100, "h": 100 }),
            ),
            op(
                "k",
                "connector",
                json!({ "type": "connector", "from": { "id": "a" }, "to": { "id": "b" } }),
            ),
        ],
    );
}

/// Turn 1: adds a post-it, moves `a`, resizes `s`, rebinds and labels `k`, archives `b`.
fn agent_turn(store: &mut Store) {
    write(
        store,
        Some(1),
        vec![
            node("n", 600.0),
            op("a", "node", json!({ "x": 40, "y": 20 })),
        ],
    );
    write(
        store,
        Some(1),
        vec![
            op("s", "shape", json!({ "w": 160 })),
            op(
                "k",
                "connector",
                json!({ "to": { "id": "n" }, "label": "next" }),
            ),
            op("b", "node", json!({ "archived_at": 1 })),
        ],
    );
}

fn records(store: &Store) -> crate::board_log::resolve::State {
    store.open_board_records(BOARD, None).unwrap().records
}

fn op_count(store: &Store) -> i64 {
    store
        .conn
        .query_row("SELECT COUNT(*) FROM board_ops", [], |row| row.get(0))
        .unwrap()
}

#[test]
fn a_turn_batch_carries_its_actor_and_message_and_shows_as_activity() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    board(&mut store);
    agent_turn(&mut store);
    let (actor, message): (String, String) = store
        .conn
        .query_row(
            "SELECT actor, message FROM board_ops WHERE record_id = 'n'",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .unwrap();
    let session_actor = automerge::ActorId::from(crate::attribution::session_actor(SESSION));
    assert_eq!(actor, session_actor.to_hex_string());
    assert_eq!(message, crate::attribution::turn_message(SESSION, 1));
    let mut active: Vec<(String, String)> = store
        .active_writers()
        .unwrap()
        .into_iter()
        .map(|writer| (writer.target_id, writer.writer_name))
        .collect();
    active.sort();
    let ids: Vec<&str> = active.iter().map(|(id, _)| id.as_str()).collect();
    assert_eq!(ids, ["a", "b", "k", "n", "s"]);
    assert!(active.iter().all(|(_, name)| name == "Ledger"));
    let turns = store.session_turns(SESSION).unwrap();
    assert_eq!(turns.len(), 1);
    assert_eq!((turns[0].turn, turns[0].docs), (1, 1));
}

#[test]
fn turn_changes_reports_each_item_the_turn_changed() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    board(&mut store);
    agent_turn(&mut store);
    // A person's later edit is not the turn's: the diff reads the turn's own ops.
    write(&mut store, None, vec![op("a", "node", json!({ "x": 500 }))]);
    let changes = store.turn_changes(SESSION, 1).unwrap();
    assert_eq!(changes.items.len(), 1);
    let item = &changes.items[0];
    assert_eq!(
        (item.kind.as_str(), item.title.as_str()),
        ("board", "Summer sale launch")
    );
    let node_change = |id: &str| {
        item.edits.iter().find_map(|edit| match edit {
            Edit::Node {
                node_id,
                change,
                from,
                to,
                aspects,
                ..
            } if node_id == id => Some((*change, *from, *to, aspects.clone())),
            _ => None,
        })
    };
    assert_eq!(node_change("n").unwrap().0, ChangeKind::Added);
    assert_eq!(
        node_change("a").unwrap(),
        (
            ChangeKind::Moved,
            Some((0.0, 0.0)),
            Some((40.0, 20.0)),
            vec![Aspect::Moved]
        )
    );
    assert_eq!(node_change("b").unwrap().0, ChangeKind::Removed);
    let (change, _, _, aspects) = node_change("s").unwrap();
    assert_eq!(
        (change, aspects),
        (ChangeKind::Edited, vec![Aspect::Resized])
    );
    let connector = item.edits.iter().find_map(|edit| match edit {
        Edit::Connection {
            change,
            to_node,
            label,
            aspects,
            ..
        } => Some((*change, to_node.clone(), label.clone(), aspects.clone())),
        _ => None,
    });
    assert_eq!(
        connector.unwrap(),
        (
            ChangeKind::Edited,
            "n".to_owned(),
            Some("next".to_owned()),
            vec![Aspect::TextEdited, Aspect::Rebound]
        )
    );
    let as_json = serde_json::to_value(item).unwrap();
    assert!(as_json["edits"].as_array().unwrap().iter().all(|edit| {
        ["added", "removed", "moved", "edited"].contains(&edit["change"].as_str().unwrap())
    }));
}

#[test]
fn revert_puts_back_the_turn_as_one_batch_and_archives_what_it_made() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    board(&mut store);
    let before = records(&store);
    agent_turn(&mut store);
    let report = store.revert_turn(SESSION, 1).unwrap();
    assert!(report.skipped.is_empty(), "{:?}", report.skipped);
    assert_eq!(report.reverted.len(), 5);
    assert!(
        report
            .reverted
            .iter()
            .any(|item| item.target == "connection")
    );
    let after = records(&store);
    for id in ["a", "b", "s", "k"] {
        assert_eq!(after[id], before[id], "{id} is back as it was");
    }
    assert!(
        after["n"]["archived_at"].is_i64(),
        "the new post-it is archived, not deleted"
    );
    let (batches, message): (i64, String) = store
        .conn
        .query_row(
            "SELECT COUNT(DISTINCT batch_id), MAX(message) FROM board_ops
             WHERE message LIKE 'revert %'",
            [],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .unwrap();
    assert_eq!(batches, 1);
    assert_eq!(
        message,
        format!("revert {}", crate::attribution::turn_message(SESSION, 1))
    );

    let ops = op_count(&store);
    let again = store.revert_turn(SESSION, 1).unwrap();
    assert!(again.reverted.is_empty() && again.skipped.is_empty());
    assert_eq!(op_count(&store), ops, "a second revert writes nothing");
}

#[test]
fn a_field_someone_changed_since_is_left_and_reported() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    board(&mut store);
    agent_turn(&mut store);
    // Maya drags `a` sideways and writes on the new post-it after the agent.
    write(&mut store, None, vec![op("a", "node", json!({ "x": 90 }))]);
    write(&mut store, None, vec![op("n", "node", json!({ "w": 200 }))]);
    let report = store.revert_turn(SESSION, 1).unwrap();
    let after = records(&store);
    assert_eq!(after["a"]["x"], json!(90), "her x stays");
    assert_eq!(after["a"]["y"], json!(0), "the agent's y goes back");
    assert!(
        !after["n"].contains_key("archived_at"),
        "what she edited stays"
    );
    let skipped: Vec<(&str, &str)> = report
        .skipped
        .iter()
        .map(|item| (item.target_id.as_str(), item.reason.as_str()))
        .collect();
    assert!(skipped.contains(&("a", "x edited after the agent changed it")));
    assert!(skipped.contains(&("n", "edited after the agent changed it")));
}

#[test]
fn an_old_automerge_turn_on_a_migrated_board_stays_readable_and_is_reported() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    let board_id = store
        .create_board("Summer sale launch")
        .unwrap()
        .board
        .id()
        .to_owned();
    with_attribution(Some(Attribution::session_turn(SESSION, 2)), || {
        store
            .edit_board(&board_id, |board| board.set_title("Summer launch"))
            .unwrap();
    });
    store.migrate_board(&board_id).unwrap();
    assert_eq!(store.session_turns(SESSION).unwrap()[0].turn, 2);
    assert_eq!(store.turn_changes(SESSION, 2).unwrap().items.len(), 0);
    let report = store.revert_turn(SESSION, 2).unwrap();
    assert_eq!(report.skipped.len(), 1);
    assert!(report.skipped[0].reason.contains("op log"));
    let title = &records_of(&store, &board_id)[&board_id]["title"];
    assert_eq!(title, &json!("Summer launch"));
}

fn records_of(store: &Store, board_id: &str) -> crate::board_log::resolve::State {
    store.open_board_records(board_id, None).unwrap().records
}

#[test]
fn a_board_title_change_reads_as_text_and_reverts() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    board(&mut store);
    write(
        &mut store,
        Some(3),
        vec![op(BOARD, "board", json!({ "title": "Launch" }))],
    );
    let changes = store.turn_changes(SESSION, 3).unwrap();
    assert_eq!(
        changes.items[0].edits,
        [Edit::Text {
            before: "Summer sale launch".into(),
            after: "Launch".into()
        }]
    );
    let report = store.revert_turn(SESSION, 3).unwrap();
    assert_eq!(report.reverted[0].target, "doc");
    assert_eq!(records(&store)[BOARD]["title"], json!("Summer sale launch"));
}

#[test]
fn reverting_a_turn_puts_back_a_shapes_text_type_and_style() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = open_store(&dir);
    board(&mut store);
    write(
        &mut store,
        None,
        vec![op(
            "s",
            "shape",
            json!({ "shape": "diamond", "text": "Paid?", "style": { "fill": "yellow" } }),
        )],
    );
    let before = records(&store);
    write(
        &mut store,
        Some(2),
        vec![
            op(
                "s",
                "shape",
                json!({ "shape": "ellipse", "text": "Shipped", "style": { "stroke": "red", "dash": "dotted" } }),
            ),
            op(
                "m",
                "shape",
                json!({ "type": "shape", "shape": "sticky", "text": "Call the courier", "x": 0, "y": 0, "w": 140, "h": 140 }),
            ),
        ],
    );
    assert_eq!(records(&store)["s"]["text"], "Shipped");
    let report = store.revert_turn(SESSION, 2).unwrap();
    assert!(report.skipped.is_empty(), "{:?}", report.skipped);
    let after = records(&store);
    assert_eq!(after["s"], before["s"], "type, text and style are back");
    assert!(
        after["m"]["archived_at"].is_i64(),
        "the sticky the agent made is archived"
    );
}
