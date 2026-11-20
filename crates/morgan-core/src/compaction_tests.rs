use std::{sync::mpsc, thread, time::Duration};

use automerge::{AutoCommit, ROOT, ReadDoc, transaction::Transactable};

use super::*;

fn board_log_len(conn: &Connection, board_id: &str) -> i64 {
    conn.query_row(
        "SELECT count(*) FROM doc_changes WHERE doc_id = ?1",
        [board_id],
        |row| row.get(0),
    )
    .unwrap()
}

fn latest_seq(conn: &Connection) -> i64 {
    conn.query_row("SELECT max(seq) FROM doc_changes", [], |row| row.get(0))
        .unwrap()
}

// Populate the log to the threshold with real deltas from a separate replica.
// Write the fixture in one SQLite transaction to avoid hundreds of individual commits.
fn fill_board_log(store: &mut Store, opened: &mut OpenedBoard) -> String {
    let original_node = opened.board.nodes()[0].id.clone();
    let mut actor = AutoCommit::load(&opened.board.tracked_mut().save_full()).unwrap();
    let nodes = actor.get(ROOT, "nodes").unwrap().unwrap().1;
    let node = actor.get(nodes, original_node.as_str()).unwrap().unwrap().1;
    let board_id = opened.board.id();
    let tx = store.conn.transaction().unwrap();
    for x in 1..COMPACTION_THRESHOLD {
        let before = actor.get_heads();
        actor.put(&node, "x", x).unwrap();
        tx.execute(
            "INSERT INTO doc_changes (doc_id, bytes) VALUES (?1, ?2)",
            params![board_id, actor.save_after(&before)],
        )
        .unwrap();
    }
    tx.commit().unwrap();
    original_node
}

#[test]
fn compaction_reopens_with_all_changes_and_advances_an_older_cursor() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("s.sqlite3");
    let mut store = Store::open(&path).unwrap();
    let mut opened = store.open_default_board().unwrap();
    let board_id = opened.board.id().to_owned();
    let mut polling_peer = AutoCommit::load(&opened.board.tracked_mut().save_full()).unwrap();
    let cursor = latest_seq(&store.conn);
    let original_node = fill_board_log(&mut store, &mut opened);
    let pre_compact_seq = latest_seq(&store.conn);
    assert_eq!(board_log_len(&store.conn, &board_id), COMPACTION_THRESHOLD);
    let existing_content = opened.board.nodes()[0].content_id.clone();

    let added = opened.add_node(NodeKind::Doc, 10.0, 20.0);
    store.save(&mut opened).unwrap();
    drop(store);

    let store = Store::open(&path).unwrap();
    assert_eq!(board_log_len(&store.conn, &board_id), 1);
    assert_eq!(board_log_len(&store.conn, &existing_content), 1);
    let compacted_at: i64 = store
        .conn
        .query_row(
            "SELECT compacted_at FROM docs WHERE id = ?1",
            [&board_id],
            |row| row.get(0),
        )
        .unwrap();
    assert!(compacted_at > 0);
    let (snapshot_seq, snapshot): (i64, Vec<u8>) = store
        .conn
        .query_row(
            "SELECT seq, bytes FROM doc_changes WHERE doc_id = ?1 AND seq > ?2",
            params![board_id, cursor],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .unwrap();
    assert!(snapshot_seq > pre_compact_seq);
    assert_eq!(snapshot_seq, latest_seq(&store.conn));
    polling_peer.load_incremental(&snapshot).unwrap();
    let mut reopened = store.open_board(&board_id).unwrap();
    let mut saved = AutoCommit::load(&reopened.board.tracked_mut().save_full()).unwrap();
    assert_eq!(polling_peer.get_heads(), saved.get_heads());
    let nodes = reopened.board.nodes();
    assert_eq!(
        nodes
            .iter()
            .find(|node| node.id == original_node)
            .unwrap()
            .x,
        (COMPACTION_THRESHOLD - 1) as f64,
    );
    let added_node = nodes.iter().find(|node| node.id == added).unwrap();
    assert!(reopened.contents.contains_key(&added_node.content_id));
}

#[test]
fn a_peer_appending_during_compaction_keeps_its_changes() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("s.sqlite3");
    let mut store = Store::open(&path).unwrap();
    let mut opened = store.open_default_board().unwrap();
    fill_board_log(&mut store, &mut opened);
    let board_id = opened.board.id().to_owned();
    let mut peer = Store::open(&path).unwrap();
    let mut peer_board = peer.open_board(&board_id).unwrap();
    let (waiting, wait_for_peer) = mpsc::channel();
    let (committed, wait_for_commit) = mpsc::channel();
    peer.conn
        .busy_handler(Some(move |attempt| {
            attempt == 0
                && waiting.send(()).is_ok()
                && wait_for_commit
                    .recv_timeout(Duration::from_secs(10))
                    .is_ok()
        }))
        .unwrap();

    let compacted_node = opened.add_node(NodeKind::Doc, 10.0, 20.0);
    let appended_node = thread::scope(|scope| {
        let mut append = None;
        store
            .save_with(&mut opened, |tx| {
                assert_eq!(board_log_len(tx, &board_id), 1);
                append = Some(scope.spawn(move || {
                    let appended_node = peer_board.add_node(NodeKind::PostIt, 30.0, 40.0);
                    peer.save(&mut peer_board).unwrap();
                    appended_node
                }));
                wait_for_peer.recv_timeout(Duration::from_secs(10)).unwrap();
                Ok(())
            })
            .unwrap();
        committed.send(()).unwrap();
        append.unwrap().join().unwrap()
    });

    assert_eq!(board_log_len(&store.conn, &board_id), 2);
    let reopened = store.open_board(&board_id).unwrap();
    let nodes = reopened.board.nodes();
    assert!(nodes.iter().any(|node| node.id == compacted_node));
    assert!(nodes.iter().any(|node| node.id == appended_node));
}

#[test]
fn migrating_an_existing_store_preserves_its_change_log() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("s.sqlite3");
    {
        let conn = Connection::open(&path).unwrap();
        for (idx, migration) in MIGRATIONS.iter().take(2).enumerate() {
            conn.execute_batch(migration).unwrap();
            conn.pragma_update(None, "user_version", idx as i64 + 1)
                .unwrap();
        }
        let mut previous_store = Store {
            conn,
            path: path.clone(),
        };
        previous_store.open_default_board().unwrap();
    }

    let mut store = Store::open(&path).unwrap();
    let opened = store.open_default_board().unwrap();
    assert_eq!(opened.board.nodes().len(), 2);
    let compacted_at: Option<i64> = store
        .conn
        .query_row(
            "SELECT compacted_at FROM docs WHERE id = ?1",
            [opened.board.id()],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(compacted_at, None);
}
