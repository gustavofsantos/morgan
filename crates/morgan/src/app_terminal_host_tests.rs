//! The terminal host (#183): frames on the wire, input bytes, previews, and a real shell started
//! from a row, streamed to a view, acknowledged, resized and stopped.

use std::time::{Duration, Instant};

use morgan_terminal::{Event, Exit, Size};

use super::{frame, input_bytes, link_allowed, preview_lines, pump};
use crate::app::{AppState, app_state};

const SOON: Duration = Duration::from_secs(10);

fn state(dir: &tempfile::TempDir) -> AppState {
    let store = morgan_core::Store::open(&dir.path().join("morgan.sqlite3")).unwrap();
    let env = morgan_core::settings::Env {
        config: Some(dir.path().join("config.toml").into()),
        ..Default::default()
    };
    app_state(store, env)
}

fn new_row(app: &AppState, dir: &tempfile::TempDir) -> String {
    app.create_terminal(dir.path().to_string_lossy().into_owned(), 80, 24)
        .unwrap()
        .id
}

fn eventually(mut check: impl FnMut() -> bool) -> bool {
    let deadline = Instant::now() + SOON;
    while Instant::now() < deadline {
        if check() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    check()
}

/// Reads frames like a view: acknowledges output, notes a resize to 90×20, until `needle` shows.
fn read_until(
    app: &AppState,
    received: &std::sync::mpsc::Receiver<Vec<u8>>,
    needle: &str,
) -> (Vec<u8>, bool) {
    let mut output = Vec::new();
    let mut resized = false;
    let started = Instant::now();
    while started.elapsed() < SOON && !String::from_utf8_lossy(&output).contains(needle) {
        let Ok(frame) = received.recv_timeout(Duration::from_millis(200)) else {
            continue;
        };
        if frame[0] == frame::OUTPUT {
            output.extend_from_slice(&frame[1..]);
            app.terminal_ack("view-1".into(), 1).unwrap();
        }
        resized |= frame[..] == [frame::RESIZED, 0, 90, 0, 20];
    }
    (output, resized)
}

#[test]
fn frames_carry_a_tag_then_the_payload() {
    assert_eq!(frame::snapshot(b"hi"), [frame::SNAPSHOT, b'h', b'i']);
    assert_eq!(
        frame::event(&Event::Output(b"ls\r\n".to_vec()))[0],
        frame::OUTPUT
    );
    assert_eq!(
        frame::event(&Event::Resized(Size {
            cols: 300,
            rows: 40
        })),
        [frame::RESIZED, 1, 44, 0, 40]
    );
    let exited = frame::event(&Event::Exited(Exit {
        code: 258,
        signal: Some("Hangup".into()),
    }));
    assert_eq!(&exited[..5], [frame::EXITED, 0, 0, 1, 2]);
    assert_eq!(&exited[5..], b"Hangup");
}

#[test]
fn input_is_text_or_a_binary_string() {
    assert_eq!(input_bytes("é\r", false), "é\r".as_bytes());
    // xterm.js sends mouse reports as one character per byte.
    assert_eq!(
        input_bytes("\u{1b}[M\u{20}\u{ff}", true),
        [0x1b, b'[', b'M', 0x20, 0xff]
    );
    assert_eq!(input_bytes("€", true), [b'?']);
}

#[test]
fn a_preview_is_the_last_lines_without_the_empty_ones_below() {
    assert!(preview_lines("").is_empty());
    assert_eq!(preview_lines("a  \nb\n\n\n"), ["a", "b"]);
    let many: String = (0..40).map(|n| format!("line{n}\n")).collect();
    let lines = preview_lines(&many);
    assert_eq!(lines.len(), 24);
    assert_eq!(lines[0], "line16");
    assert_eq!(lines[23], "line39");
}

#[test]
fn a_terminal_starts_streams_takes_input_resizes_and_stops() {
    let dir = tempfile::tempdir().unwrap();
    let app = state(&dir);
    let id = new_row(&app, &dir);
    assert_eq!(app.terminal_info(id.clone()).unwrap().state, "new");
    assert!(app.terminal_input(id.clone(), "x".into(), false).is_err());
    assert!(app.terminal_attach(&id, "view-1").is_err());

    let info = app.terminal_start(id.clone(), 100, 30).unwrap();
    assert_eq!((info.state, info.cols, info.rows), ("running", 100, 30));
    assert!(
        app.terminal_start(id.clone(), 80, 24).is_err(),
        "already running"
    );

    let view = app.terminal_attach(&id, "view-1").unwrap();
    let (frames, received) = std::sync::mpsc::channel::<Vec<u8>>();
    let pumping = std::thread::spawn(move || {
        pump(view, |frame| frames.send(frame).is_ok());
    });
    let first = received.recv_timeout(SOON).unwrap();
    assert_eq!(first[0], frame::SNAPSHOT);

    app.terminal_resize(id.clone(), 90, 20).unwrap();
    app.terminal_input(id.clone(), "echo from-the-view\r".into(), false)
        .unwrap();
    let (output, resized) = read_until(&app, &received, "from-the-view\r\n");
    assert!(String::from_utf8_lossy(&output).contains("from-the-view"));
    assert!(resized);
    let preview = app.terminal_preview(id.clone()).unwrap();
    assert!(
        preview
            .lines
            .iter()
            .any(|line| line.contains("from-the-view"))
    );

    let stopped = app.terminal_stop(id.clone()).unwrap();
    assert_eq!(stopped.state, "exited");
    pumping.join().unwrap();
    let last = received.try_iter().last().expect("an exit frame");
    assert_eq!(last[0], frame::EXITED);
    // The row keeps the last screen for the preview and a restart is allowed.
    assert!(!app.terminal_preview(id.clone()).unwrap().lines.is_empty());
    assert!(app.terminal_input(id.clone(), "x".into(), false).is_err());
    app.terminal_detach("view-1".into()).unwrap();
    assert_eq!(app.terminal_start(id, 80, 24).unwrap().state, "running");
}

#[test]
fn a_shell_that_exits_on_its_own_is_recorded_when_the_row_is_read() {
    let dir = tempfile::tempdir().unwrap();
    let app = state(&dir);
    let id = new_row(&app, &dir);
    app.terminal_start(id.clone(), 80, 24).unwrap();
    app.terminal_input(id.clone(), "exit 4\r".into(), false)
        .unwrap();
    assert!(eventually(
        || app.terminal_info(id.clone()).unwrap().state == "exited"
    ));
    let info = app.terminal_info(id).unwrap();
    assert_eq!(info.exit_code, Some(4));
}

#[test]
fn a_view_that_never_attached_to_a_missing_terminal_is_refused_and_unknown_ids_are_ignored() {
    let dir = tempfile::tempdir().unwrap();
    let app = state(&dir);
    assert!(app.terminal_info("missing".into()).is_err());
    assert!(app.terminal_start("missing".into(), 80, 24).is_err());
    app.terminal_detach("nobody".into()).unwrap();
    app.terminal_ack("nobody".into(), 3).unwrap();
}

#[test]
fn a_row_whose_folder_vanished_does_not_start() {
    let dir = tempfile::tempdir().unwrap();
    let app = state(&dir);
    let gone = tempfile::tempdir().unwrap();
    let path = gone.path().to_path_buf();
    let id = app
        .create_terminal(path.to_string_lossy().into_owned(), 80, 24)
        .unwrap()
        .id;
    drop(gone);
    assert!(
        app.terminal_start(id, 80, 24)
            .unwrap_err()
            .contains("does not exist")
    );
}

#[test]
fn only_web_and_mail_links_open() {
    assert!(link_allowed("https://example.com/docs?a=1#top"));
    assert!(link_allowed("HTTP://localhost:3000"));
    assert!(link_allowed("mailto:jun@example.com"));
    for refused in [
        "file:///etc/passwd",
        "javascript:alert(1)",
        "ssh://host",
        "vscode://open",
        "/usr/bin/open",
        "https://a b",
        "https://a\nb",
        "",
    ] {
        assert!(!link_allowed(refused), "{refused:?} must not open");
    }
    let dir = tempfile::tempdir().unwrap();
    let app = state(&dir);
    assert!(
        app.terminal_open_link("file:///etc/passwd".into())
            .unwrap_err()
            .contains("only web")
    );
}
