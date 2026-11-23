//! Timing for the board op log (#146). Ignored by default; run in release mode:
//! `cargo test -p morgan-core --release --test board_log_timing -- --ignored --nocapture`

use std::time::{Duration, Instant};

use morgan_core::Store;
use morgan_core::board_log::OpInput;
use serde_json::{Map, Value, json};

const BOARD: &str = "0198c1a2-0000-7000-8000-0000000000aa";
const RUNS: usize = 5;

fn shape_op(n: usize, x: i64) -> OpInput {
    let set: Map<String, Value> = json!({
        "type": "shape", "x": x, "y": n as i64, "w": 120, "h": 80, "rotation": 0,
        "z": format!("a{n:06}"), "locked": false, "created_at": 1_700_000_000_000i64
    })
    .as_object()
    .unwrap()
    .clone();
    OpInput {
        record_id: format!("shape-{n:05}"),
        record_type: "shape".to_owned(),
        set,
    }
}

fn median(mut times: Vec<Duration>) -> Duration {
    times.sort();
    times[times.len() / 2]
}

#[test]
#[ignore = "timing; run in release mode with --ignored --nocapture"]
fn write_500_ops_and_load_2000_records() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = Store::open(&dir.path().join("morgan.sqlite3")).unwrap();

    // 2,000 records, one op each: four snapshots, then 250 more ops as the tail.
    let create: Vec<OpInput> = (0..2000).map(|n| shape_op(n, n as i64)).collect();
    for chunk in create.chunks(500) {
        store
            .write_board_ops(BOARD, &uuid::Uuid::now_v7().to_string(), chunk)
            .unwrap();
    }
    let tail: Vec<OpInput> = (0..250).map(|n| shape_op(n, -(n as i64))).collect();
    store
        .write_board_ops(BOARD, &uuid::Uuid::now_v7().to_string(), &tail)
        .unwrap();

    let mut write_times = Vec::new();
    for run in 0..RUNS {
        let batch: Vec<OpInput> = (0..500)
            .map(|n| shape_op(n, (run * 500 + n) as i64))
            .collect();
        let started = Instant::now();
        store
            .write_board_ops(BOARD, &uuid::Uuid::now_v7().to_string(), &batch)
            .unwrap();
        write_times.push(started.elapsed());
    }

    let mut load_times = Vec::new();
    let mut loaded_count = 0;
    for _ in 0..RUNS {
        let started = Instant::now();
        let records = store.open_board_records(BOARD, None).unwrap();
        load_times.push(started.elapsed());
        loaded_count = records.records.len();
    }
    assert_eq!(loaded_count, 2000);

    println!(
        "board_log: 500-op batch write median {:?} (runs {}); 2,000-record load (snapshot + tail) median {:?}",
        median(write_times),
        RUNS,
        median(load_times)
    );
}

#[test]
#[ignore = "timing; run in release mode with --ignored --nocapture"]
fn open_a_past_version_of_a_2000_item_board_with_a_long_history() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = Store::open(&dir.path().join("morgan.sqlite3")).unwrap();
    let create: Vec<OpInput> = (0..2000).map(|n| shape_op(n, n as i64)).collect();
    for chunk in create.chunks(500) {
        store
            .write_board_ops(BOARD, &uuid::Uuid::now_v7().to_string(), chunk)
            .unwrap();
    }
    // A long history: 2,000 small batches (moves of 10 items), 40,000 ops after the create.
    for run in 0..2000usize {
        let batch: Vec<OpInput> = (0..10)
            .map(|n| shape_op((run * 10 + n) % 2000, run as i64))
            .collect();
        store
            .write_board_ops(BOARD, &uuid::Uuid::now_v7().to_string(), &batch)
            .unwrap();
    }
    let page = store.board_history(BOARD, Some(200), None).unwrap();
    let middle = page.entries.last().unwrap().seq_last - 7_777;

    let mut open_times = Vec::new();
    let mut history_times = Vec::new();
    for _ in 0..RUNS {
        let started = Instant::now();
        let records = store.open_board_records(BOARD, Some(middle)).unwrap();
        open_times.push(started.elapsed());
        assert_eq!(records.records.len(), 2000);
        let started = Instant::now();
        store.board_history(BOARD, None, Some(middle)).unwrap();
        history_times.push(started.elapsed());
    }
    let open = median(open_times);
    println!(
        "board history: open a past version of 2,000 items median {open:?}; 50-batch history page median {:?}",
        median(history_times)
    );
    assert!(open < Duration::from_millis(200), "budget is 200 ms (#154)");
}
