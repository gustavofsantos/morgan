//! A terminal's lifecycle (#186): screens saved while it runs, exits recorded, a removed node's
//! terminal stopped, and which terminals a removal or a quit must ask about.

use std::time::{Duration, Instant};

use morgan_core::board_log::OpInput;
use morgan_core::terminals::TerminalState;
use serde_json::json;

use super::{Saved, Tick};
use crate::app::{AppState, app_state, lock};

const SOON: Duration = Duration::from_secs(10);

fn state(dir: &tempfile::TempDir) -> AppState {
    let store = morgan_core::Store::open(&dir.path().join("morgan.sqlite3")).unwrap();
    let env = morgan_core::settings::Env {
        config: Some(dir.path().join("config.toml").into()),
        ..Default::default()
    };
    app_state(store, env)
}

fn started(app: &AppState, dir: &tempfile::TempDir) -> String {
    let id = app
        .create_terminal(dir.path().to_string_lossy().into_owned(), 80, 24)
        .unwrap()
        .id;
    app.terminal_start(id.clone(), 80, 24).unwrap();
    id
}

fn eventually(mut check: impl FnMut() -> bool) -> bool {
    let deadline = Instant::now() + SOON;
    while Instant::now() < deadline {
        if check() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    check()
}

fn saved_screen(app: &AppState, id: &str) -> Option<String> {
    lock(app).unwrap().store.terminal(id).unwrap().last_screen
}

#[test]
fn a_screen_is_saved_only_when_the_output_moved() {
    let saved = Saved::default();
    assert!(saved.advance("storefront", 3));
    assert!(!saved.advance("storefront", 3));
    assert!(saved.advance("storefront", 4));
    assert!(saved.advance("checkout", 4));
}

#[test]
fn a_running_terminal_saves_its_screen_while_the_output_changes() {
    let dir = tempfile::tempdir().unwrap();
    let app = state(&dir);
    let id = started(&app, &dir);
    app.terminal_input(id.clone(), "echo checkout-redesign\r".into(), false)
        .unwrap();
    assert!(eventually(|| {
        app.tend_terminals();
        saved_screen(&app, &id).is_some_and(|screen| screen.contains("checkout-redesign\r\n"))
    }));
    // Nothing new on the screen: nothing to save.
    assert_eq!(app.tend_terminals(), Tick::default());
    // The live screen is what a view restores from.
    let screen = app.terminal_screen(id.clone()).unwrap().unwrap();
    assert!(screen.contains("checkout-redesign"));
    app.terminal_stop(id).unwrap();
}

#[test]
fn a_shell_that_exits_is_recorded_by_the_tick_with_its_last_screen() {
    let dir = tempfile::tempdir().unwrap();
    let app = state(&dir);
    let id = started(&app, &dir);
    app.terminal_input(id.clone(), "echo bye; exit 7\r".into(), false)
        .unwrap();
    assert!(eventually(|| {
        app.tend_terminals();
        lock(&app).unwrap().store.terminal(&id).unwrap().state == TerminalState::Exited
    }));
    let row = lock(&app).unwrap().store.terminal(&id).unwrap();
    assert_eq!(row.exit_code, Some(7));
    assert!(row.last_screen.unwrap().contains("bye"));
}

#[test]
fn a_terminal_whose_node_was_removed_is_stopped_by_the_tick() {
    let dir = tempfile::tempdir().unwrap();
    let app = state(&dir);
    let id = started(&app, &dir);
    {
        // A removal by any writer (an agent's included): the node archived, the row follows it.
        let mut core = lock(&app).unwrap();
        let board = core.store.create_op_board("Checkout redesign").unwrap();
        let node = "019a3b2c-0000-7000-8000-000000000001".to_owned();
        let op = |set: serde_json::Value| OpInput {
            record_id: node.clone(),
            record_type: "node".into(),
            set: set.as_object().unwrap().clone(),
        };
        let place = op(
            json!({"type": "node", "kind": "terminal", "content_id": id, "x": 0, "y": 0, "w": 656, "h": 424}),
        );
        core.store
            .write_board_ops(&board, "019a3b2c-0000-7000-8000-000000000002", &[place])
            .unwrap();
        let remove = op(json!({"archived_at": 1}));
        core.store
            .write_board_ops(&board, "019a3b2c-0000-7000-8000-000000000003", &[remove])
            .unwrap();
    }
    let tick = app.tend_terminals();
    assert_eq!(tick.stopped, 1);
    let info = app.terminal_info(id.clone()).unwrap();
    assert_eq!(info.state, "exited");
    // Its last screen stays for an undo.
    assert!(app.terminal_screen(id).unwrap().is_some());
}

#[test]
fn only_a_terminal_running_a_program_asks_before_a_removal_or_a_quit() {
    let dir = tempfile::tempdir().unwrap();
    let app = state(&dir);
    let idle = started(&app, &dir);
    let busy = started(&app, &dir);
    let never = app
        .create_terminal(dir.path().to_string_lossy().into_owned(), 80, 24)
        .unwrap()
        .id;
    // A shell at its prompt asks nothing.
    assert!(app.quit_hold().is_none());
    app.terminal_input(busy.clone(), "sleep 30\r".into(), false)
        .unwrap();
    let ids = vec![idle.clone(), busy.clone(), never, "missing".into()];
    assert!(eventually(|| app
        .terminal_programs(ids.clone())
        .unwrap()
        .len()
        == 1));
    let programs = app.terminal_programs(ids).unwrap();
    assert_eq!(programs[0].id, busy);
    assert_eq!(programs[0].program, "sleep");
    let held = app.quit_hold().expect("a quit asks first");
    assert_eq!(held.runs, 0);
    assert_eq!(held.terminals, programs);
    assert_eq!(
        serde_json::to_value(&held).unwrap()["terminals"][0]["program"],
        json!("sleep")
    );
    app.terminal_stop(busy).unwrap();
    app.terminal_stop(idle).unwrap();
    assert!(app.quit_hold().is_none());
}

#[test]
fn a_terminal_stopped_by_a_crash_shows_its_saved_screen_or_none() {
    let dir = tempfile::tempdir().unwrap();
    let app = state(&dir);
    let saved = app
        .create_terminal(dir.path().to_string_lossy().into_owned(), 80, 24)
        .unwrap()
        .id;
    let unsaved = app
        .create_terminal(dir.path().to_string_lossy().into_owned(), 80, 24)
        .unwrap()
        .id;
    {
        let mut core = lock(&app).unwrap();
        for id in [&saved, &unsaved] {
            core.store.start_terminal(id, 80, 24).unwrap();
        }
        core.store
            .save_terminal_screen(&saved, "$ pnpm test")
            .unwrap();
    }
    // The next launch: rows still `running` lost their process.
    drop(app);
    let app = state(&dir);
    let info = app.terminal_info(saved.clone()).unwrap();
    assert_eq!(info.state, "stopped_by_quit");
    assert_eq!(
        app.terminal_screen(saved).unwrap().as_deref(),
        Some("$ pnpm test")
    );
    assert_eq!(app.terminal_screen(unsaved).unwrap(), None);
    assert!(app.terminal_screen("missing".into()).is_err());
}
