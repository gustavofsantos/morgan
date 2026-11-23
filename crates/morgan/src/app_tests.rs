use automerge::{AutoCommit, transaction::Transactable};
use base64::Engine;

use super::*;

fn state() -> (tempfile::TempDir, AppState) {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(&dir.path().join("morgan.sqlite3")).unwrap();
    let env = settings::Env {
        config: Some(dir.path().join("config.toml").into()),
        ..settings::Env::default()
    };
    (dir, app_state(store, env))
}

fn encode(bytes: Vec<u8>) -> String {
    BASE64.encode(bytes)
}

#[test]
fn health_reports_the_store() {
    let (_dir, state) = state();
    let health = health_of(&state).unwrap();
    assert_eq!(health.journal_mode, "wal");
    assert_eq!(health.version, morgan_core::VERSION);
}

#[test]
fn saving_or_polling_before_a_board_is_open_is_refused() {
    let (_dir, state) = state();
    assert_eq!(save(&state, vec![]).unwrap_err(), "no board is open");
    assert_eq!(
        poll(&state, "x", 0).err().unwrap(),
        "board is no longer open"
    );
}

#[test]
fn a_content_change_saved_by_the_ui_is_stored_and_a_bad_payload_is_rejected() {
    let (_dir, state) = state();
    let snapshot = open_board_snapshot(&state, None).unwrap();
    assert_eq!(
        snapshot.records.len(),
        3,
        "the board record and two seeded nodes"
    );
    let (content_id, encoded) = snapshot.contents.iter().next().unwrap();
    let mut ui = AutoCommit::load(&BASE64.decode(encoded).unwrap()).unwrap();
    let before = ui.get_heads();
    ui.put(automerge::ROOT, "created_at", 1_i64).unwrap();
    save(
        &state,
        vec![DocChanges {
            doc_id: content_id.clone(),
            changes: encode(ui.save_after(&before)),
        }],
    )
    .unwrap();

    let invalid = save(
        &state,
        vec![DocChanges {
            doc_id: "d1".to_owned(),
            changes: "***".to_owned(),
        }],
    );
    assert!(invalid.unwrap_err().starts_with("doc d1:"));
}

#[test]
fn opening_a_board_still_on_automerge_moves_it_to_the_op_log() {
    let (_dir, state) = state();
    let board_id = {
        let mut core = state.core.lock().unwrap();
        let mut opened = core.store.create_board("Summer sale launch").unwrap();
        opened
            .create_node(morgan_core::board::NodeKind::PostIt, "Ask Maya", 0.0, 0.0)
            .unwrap();
        core.store.save(&mut opened).unwrap();
        opened.board.id().to_owned()
    };
    let snapshot = state.open_board(board_id.clone()).unwrap();
    assert_eq!(snapshot.board_id, board_id);
    assert_eq!(snapshot.records[&board_id]["title"], "Summer sale launch");
    assert_eq!(snapshot.contents.len(), 1);
    let past = state
        .open_board_records(board_id.clone(), Some(snapshot.cursor))
        .unwrap();
    assert_eq!(past.records.len(), snapshot.records.len());
}

#[test]
fn polling_returns_the_cursor_and_counts_ticks() {
    let (_dir, state) = state();
    let snapshot = open_board_snapshot(&state, None).unwrap();
    // The cursor is read before the first open creates the default board, so the
    // first poll may replay those rows; the next one, from the new cursor, is quiet.
    let first = poll(&state, &snapshot.board_id, snapshot.cursor).unwrap();
    let second = poll(&state, &snapshot.board_id, first.cursor).unwrap();
    assert!(second.docs.is_empty());
    assert_eq!(second.cursor, first.cursor);
    assert_eq!(state.core.lock().unwrap().polls.ticks, 2);
    assert!(poll(&state, "another-board", 0).is_err());
}

#[test]
fn the_poll_summary_resets_after_its_window() {
    let mut polls = PollSummary::new();
    polls.record(true);
    assert_eq!((polls.ticks, polls.applies), (1, 1));
    polls.window_start = std::time::Instant::now() - POLL_SUMMARY_WINDOW;
    polls.record(false);
    assert_eq!((polls.ticks, polls.applies), (0, 0));
}

#[test]
fn a_poisoned_lock_is_reported() {
    let (_dir, state) = state();
    let state = std::sync::Arc::new(state);
    let other = state.clone();
    let _ = std::thread::spawn(move || {
        let _guard = other.core.lock().unwrap();
        panic!("poison");
    })
    .join();
    assert_eq!(health_of(&state).err().unwrap(), "store lock poisoned");
}

#[test]
fn settings_follow_the_file_and_polling_reports_only_changes() {
    let (dir, state) = state();
    let first = state.read_settings().unwrap();
    assert!(first.view.settings.canvas.grid);
    assert_eq!(first.view.error, None);
    assert_eq!(first.view.data_dir.active, dir.path());
    assert!(
        state
            .poll_settings(first.revision.clone())
            .unwrap()
            .is_none()
    );

    let saved = state
        .update_settings(SettingsUpdate {
            canvas_grid: Some(false),
            ..SettingsUpdate::default()
        })
        .unwrap();
    assert!(!saved.view.settings.canvas.grid);
    assert_ne!(saved.revision, first.revision);

    // A hand edit shows up on the next poll.
    std::fs::write(dir.path().join("config.toml"), "[canvas\n").unwrap();
    let polled = state.poll_settings(saved.revision).unwrap().unwrap();
    assert!(polled.view.error.is_some());
    assert!(state.update_settings(SettingsUpdate::default()).is_err());
}

#[test]
fn the_switcher_creates_edits_and_opens_boards_and_the_last_opened_one_comes_back() {
    let (_dir, state) = state();
    let launch = open_board_snapshot(&state, None).unwrap().board_id;

    let summer_sale = state.create_board("Summer sale launch".to_owned()).unwrap();
    let renamed = state
        .rename_board(summer_sale.board_id.clone(), "Peak season retro".to_owned())
        .unwrap();
    let pinned = state
        .set_board_pinned(summer_sale.board_id.clone(), true)
        .unwrap();
    let archived = state
        .set_board_archived(summer_sale.board_id.clone(), true)
        .unwrap();
    assert_eq!(renamed.title, "Peak season retro");
    assert!(pinned.pinned);
    assert!(archived.archived_at.is_some());
    assert_eq!(state.list_boards().unwrap().len(), 2);

    let opened = state.open_board(summer_sale.board_id.clone()).unwrap();
    assert_eq!(opened.board_id, summer_sale.board_id);
    assert_eq!(
        state.open_default_board().unwrap().board_id,
        summer_sale.board_id
    );
    assert_ne!(launch, summer_sale.board_id);
    assert!(
        state
            .rename_board(summer_sale.board_id, "  ".to_owned())
            .is_err()
    );
}

#[test]
fn the_change_seq_moves_on_board_writes_and_not_on_reads() {
    let (_dir, state) = state();
    let before = state.latest_change_seq().unwrap();
    let board = state.create_board("Summer sale launch".to_owned()).unwrap();
    let after_create = state.latest_change_seq().unwrap();
    assert!(after_create > before);

    state.list_boards().unwrap();
    assert_eq!(state.latest_change_seq().unwrap(), after_create);

    state.set_board_pinned(board.board_id, true).unwrap();
    assert!(state.latest_change_seq().unwrap() > after_create);
}

#[test]
fn knowledge_lists_filters_and_refuses_bad_filters() {
    let (_dir, state) = state();
    let board = open_board_snapshot(&state, None).unwrap().board_id;

    let all = state.knowledge(KnowledgeArgs::default()).unwrap();
    assert_eq!(all.len(), 2, "the seeded doc and post-it");
    assert!(all.iter().all(|item| item.placements[0].board_id == board));
    let postits: KnowledgeArgs =
        serde_json::from_value(serde_json::json!({"kind": "postit"})).unwrap();
    let postits = state.knowledge(postits).unwrap();
    assert_eq!(postits.len(), 1);
    assert_eq!(postits[0].kind, "postit");
    let unplaced: KnowledgeArgs =
        serde_json::from_value(serde_json::json!({"unplaced": true})).unwrap();
    assert!(state.knowledge(unplaced).unwrap().is_empty());

    let bad_kind: KnowledgeArgs =
        serde_json::from_value(serde_json::json!({"kind": "board"})).unwrap();
    assert!(state.knowledge(bad_kind).unwrap_err().contains("kind"));
    let both: KnowledgeArgs =
        serde_json::from_value(serde_json::json!({"board_id": board, "unplaced": true})).unwrap();
    assert!(state.knowledge(both).unwrap_err().contains("not both"));
}

#[test]
fn place_content_adds_a_node_for_the_same_content_and_counts_its_boards() {
    let (_dir, state) = state();
    let launch = open_board_snapshot(&state, None).unwrap().board_id;
    let doc = state
        .knowledge(serde_json::from_value(serde_json::json!({"kind": "doc"})).unwrap())
        .unwrap()
        .remove(0)
        .content_id;
    let other = state
        .create_board("Checkout redesign".to_owned())
        .unwrap()
        .board_id;

    let placed = state.place_content(other.clone(), doc.clone()).unwrap();
    assert_eq!(placed.content_id, doc);
    assert_eq!(placed.board_id, other);
    let counts = state.board_counts().unwrap();
    assert_eq!(
        counts
            .iter()
            .find(|count| count.content_id == doc)
            .unwrap()
            .boards,
        2
    );
    assert!(state.place_content(launch, "missing".to_owned()).is_err());
}

#[test]
fn removed_items_and_restore_go_through_the_core() {
    let (_dir, state) = state();
    let board = open_board_snapshot(&state, None).unwrap().board_id;
    assert!(state.removed_items(board.clone()).unwrap().is_empty());
    assert!(
        state
            .restore_node(board.clone(), "nope".to_owned())
            .is_err()
    );
    assert!(state.removed_items("nope".to_owned()).is_err());
}

#[test]
fn sessions_are_created_and_summarized_through_the_core() {
    let (_dir, state) = state();
    let created = state.create_session("  Orders retry ".to_owned()).unwrap();
    let blank = state.create_session("  ".to_owned()).unwrap();
    let json = serde_json::to_value(&created).unwrap();
    assert_eq!(json["title"], "Orders retry");
    assert_eq!(json["state"], "idle");
    assert_eq!(
        serde_json::to_value(&blank).unwrap()["title"],
        "New session"
    );

    let summaries = state
        .session_summaries(vec![
            blank.id.clone(),
            "missing".to_owned(),
            created.id.clone(),
        ])
        .unwrap();
    let ids: Vec<_> = summaries
        .iter()
        .map(|s| {
            serde_json::to_value(s).unwrap()["id"]
                .as_str()
                .unwrap()
                .to_owned()
        })
        .collect();
    assert_eq!(ids, [blank.id, created.id]);
}

#[cfg(all(debug_assertions, feature = "dev-browser"))]
fn runtime() -> tokio::runtime::Runtime {
    tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .unwrap()
}

#[test]
fn joining_a_session_gives_its_stored_snapshot_first() {
    let (_dir, state) = state();
    let session = state.create_session("Copy assistant".to_owned()).unwrap();
    let subscription = state.join_session(&session.id).unwrap();
    let snapshot = serde_json::to_value(&subscription.snapshot).unwrap();
    assert_eq!(snapshot["type"], "snapshot");
    assert_eq!(snapshot["state"], "idle");
    assert_eq!(snapshot["items"], serde_json::json!([]));
    assert!(state.join_session("missing").is_err());
}

#[cfg(all(debug_assertions, feature = "dev-browser"))]
#[test]
fn a_scripted_run_streams_to_a_joined_subscriber_in_order_and_is_stored() {
    use crate::app::dev_runs::ScriptedRun;
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(&dir.path().join("morgan.sqlite3")).unwrap();
    let state = app_state(store, settings::Env::default());
    let session = state.create_session("Copy assistant".to_owned()).unwrap();
    runtime().block_on(async {
        let mut subscription = state.join_session(&session.id).unwrap();
        state
            .start_scripted_run(
                session.id.clone(),
                ScriptedRun {
                    text: "abcdef".to_owned(),
                    chunk_chars: 2,
                    delay_ms: 0,
                    ..ScriptedRun::default()
                },
            )
            .unwrap();
        let mut kinds = Vec::new();
        let mut text = String::new();
        while let Some(event) = subscription.recv().await {
            let json = serde_json::to_value(&event).unwrap();
            kinds.push(json["type"].as_str().unwrap().to_owned());
            if let Some(delta) = json["text"].as_str() {
                text.push_str(delta);
            }
            if json["type"] == "state" && json["state"] == "completed" {
                break;
            }
        }
        assert_eq!(text, "abcdef");
        assert_eq!(kinds.first().map(String::as_str), Some("state"));
        assert_eq!(
            kinds
                .iter()
                .filter(|kind| *kind == "item_completed")
                .count(),
            2
        );
        assert_eq!(kinds.last().map(String::as_str), Some("state"));
    });
    let again = state.join_session(&session.id).unwrap();
    let snapshot = serde_json::to_value(&again.snapshot).unwrap();
    assert_eq!(snapshot["state"], "completed");
    assert_eq!(snapshot["items"].as_array().unwrap().len(), 2);
}

#[test]
fn board_history_and_restore_go_through_the_core() {
    let (_dir, state) = state();
    let board = open_board_snapshot(&state, None).unwrap().board_id;
    let page = state.board_history(board.clone(), None, None).unwrap();
    let first = page.entries.last().unwrap().seq_last;
    state
        .rename_board(board.clone(), "Summer sale launch".to_owned())
        .unwrap();
    let restored = state.restore_board_version(board.clone(), first).unwrap();
    assert!(restored.is_some());
    let newest = &state
        .board_history(board.clone(), Some(1), None)
        .unwrap()
        .entries[0];
    assert_eq!(newest.summary, "restored an earlier version");
    assert!(state.board_history("nope".to_owned(), None, None).is_err());
    assert!(state.restore_board_version(board, 0).is_err());
}

#[test]
fn blobs_are_read_by_hash_and_the_protocol_serves_only_blob_hashes() {
    let (_dir, state) = state();
    let info = lock(&state)
        .unwrap()
        .store
        .put_blob(b"sku,price\nTEE-01,19.00\n", "text/csv", "price-sheet.csv")
        .unwrap();
    let data = state.read_blob(info.hash.clone()).unwrap();
    assert_eq!(
        BASE64.decode(&data.data).unwrap(),
        b"sku,price\nTEE-01,19.00\n"
    );
    assert!(state.read_blob("../morgan.sqlite3".to_owned()).is_err());

    let served = state.blob_response(&format!("/{}", info.hash));
    assert_eq!((served.status, served.mime.as_str()), (200, "text/csv"));
    assert_eq!(served.body, b"sku,price\nTEE-01,19.00\n");
    for (path, status) in [
        ("/../morgan.sqlite3", 400),
        ("/morgan.sqlite3", 400),
        ("/", 400),
        (&format!("/{}/x", info.hash)[..], 400),
        (&format!("/{}", "a".repeat(64))[..], 404),
    ] {
        assert_eq!(state.blob_response(path).status, status, "{path}");
    }
}
