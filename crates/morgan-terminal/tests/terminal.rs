//! A scripted program in a PTY: output reaches the model, resizes stay in order with output, an
//! attach in the middle of output misses nothing and repeats nothing, and the exit code and last
//! screen are kept.

mod common;

use common::{SIZE, SOON, bash, eventually, program, script};
use morgan_terminal::{Attachment, Error, Event, Options, Program, Size, Terminal};

/// Reads to the exit, acknowledging every chunk as a view's write callback does.
fn drain(terminal: &Terminal, attachment: &Attachment) -> Vec<Event> {
    let mut all = Vec::new();
    while let Ok(event) = attachment.events.recv_timeout(SOON) {
        terminal.ack(attachment.id, 1);
        let done = matches!(event, Event::Exited(_));
        all.push(event);
        if done {
            break;
        }
    }
    all
}

fn output_text(events: &[Event]) -> String {
    let bytes: Vec<u8> = events
        .iter()
        .filter_map(|event| match event {
            Event::Output(bytes) => Some(bytes.clone()),
            _ => None,
        })
        .flatten()
        .collect();
    String::from_utf8_lossy(&bytes).into_owned()
}

#[test]
fn output_reaches_the_model_and_the_exit_code_is_kept() {
    let terminal = script("printf 'Checkout redesign\\n'; exit 3");
    let exit = terminal.wait_exit(SOON).expect("the program exits");
    assert_eq!(exit.code, 3);
    assert_eq!(exit.signal, None);
    assert!(terminal.screen_text().contains("Checkout redesign"));
    // The saver's view: the screen with how many chunks it has parsed.
    let (chunks, formatted) = terminal.screen_state();
    assert!(chunks > 0);
    assert_eq!(formatted, terminal.state_formatted());
    // The last screen stays, and input is refused.
    let attachment = terminal.attach();
    assert!(String::from_utf8_lossy(&attachment.snapshot).contains("Checkout redesign"));
    assert_eq!(attachment.events.recv().unwrap(), Event::Exited(exit));
    assert!(matches!(terminal.write(b"ls\n"), Err(Error::Exited)));
    assert!(terminal.foreground().is_none());
}

#[test]
fn a_terminal_runs_in_its_folder_with_a_terminal_environment() {
    let folder = tempfile::tempdir().unwrap();
    let terminal = Terminal::open(&Options {
        folder: folder.path().to_owned(),
        size: SIZE,
        program: Program::Command {
            program: "/bin/sh".into(),
            args: vec![
                "-c".into(),
                "pwd; echo \"term=$TERM color=$COLORTERM\"".into(),
            ],
        },
        scrollback: 100,
    })
    .unwrap();
    terminal.wait_exit(SOON).unwrap();
    let text = terminal.screen_text();
    let real = folder.path().canonicalize().unwrap();
    assert!(text.contains(real.to_str().unwrap()), "{text}");
    assert!(
        text.contains("term=xterm-256color color=truecolor"),
        "{text}"
    );
}

#[test]
fn opening_refuses_a_missing_folder_and_an_empty_grid() {
    let missing = Options::shell("/no/such/folder/storefront", SIZE);
    assert!(matches!(Terminal::open(&missing), Err(Error::Folder(_))));
    let empty = Options::shell(std::env::temp_dir(), Size { cols: 0, rows: 24 });
    assert!(matches!(Terminal::open(&empty), Err(Error::Size { .. })));
}

#[test]
fn a_resize_reaches_the_pty_and_the_model_in_order_with_output() {
    let terminal = script("stty size; read go; stty size; read go");
    assert!(eventually(SOON, || terminal
        .screen_text()
        .contains("24 80")));
    let attachment = terminal.attach();
    let wider = Size {
        cols: 100,
        rows: 30,
    };
    terminal.resize(wider).unwrap();
    // The same size again is not a resize.
    terminal.resize(wider).unwrap();
    assert_eq!(terminal.size(), wider);
    terminal.write(b"\n").unwrap();
    assert!(eventually(SOON, || terminal
        .screen_text()
        .contains("30 100")));
    terminal.write(b"\n").unwrap();
    let events = drain(&terminal, &attachment);
    let resized = events
        .iter()
        .position(|event| *event == Event::Resized(wider));
    let printed = events
        .iter()
        .position(|event| matches!(event, Event::Output(bytes) if String::from_utf8_lossy(bytes).contains("30 100")));
    assert!(resized.is_some() && resized < printed, "{events:?}");
    assert_eq!(
        events
            .iter()
            .filter(|event| matches!(event, Event::Resized(_)))
            .count(),
        1
    );
    assert!(terminal.resize(Size { cols: 80, rows: 0 }).is_err());
}

/// The text of the cursor's row and of the row above it, from a snapshot.
fn snapshot_tail(snapshot: &[u8]) -> (String, String) {
    let mut parser = vt100::Parser::new(
        std::num::NonZeroU16::new(SIZE.rows).unwrap(),
        std::num::NonZeroU16::new(SIZE.cols).unwrap(),
        0,
    );
    parser.process(snapshot);
    let screen = parser.screen();
    let (row, _) = screen.cursor_position();
    let rows: Vec<String> = screen.rows(0, SIZE.cols).collect();
    let above = if row > 0 {
        rows[usize::from(row) - 1].clone()
    } else {
        String::new()
    };
    (rows[usize::from(row)].clone(), above)
}

fn numbers(text: &str) -> Vec<u32> {
    text.split("line")
        .skip(1)
        .filter_map(|part| {
            part.split(|c: char| !c.is_ascii_digit())
                .next()?
                .parse()
                .ok()
        })
        .collect()
}

#[test]
fn an_attach_in_the_middle_of_output_has_no_gap_and_no_repeat() {
    let terminal = script("i=0; while [ $i -lt 20000 ]; do echo line$i; i=$((i+1)); done");
    assert!(eventually(SOON, || terminal.screen_text().contains("line")));
    let attachment = terminal.attach();
    let events = drain(&terminal, &attachment);
    let (partial, above) = snapshot_tail(&attachment.snapshot);
    let seen = numbers(&format!("{partial}{}", output_text(&events)));
    assert!(!seen.is_empty(), "attached after the output ended");
    assert_eq!(*seen.last().unwrap(), 19_999);
    for pair in seen.windows(2) {
        assert_eq!(pair[1], pair[0] + 1, "a gap or a repeat at {pair:?}");
    }
    if let Some(before) = numbers(&above).first() {
        assert_eq!(seen[0], before + 1);
    }
    assert!(matches!(events.last(), Some(Event::Exited(_))));
}

#[test]
fn a_detached_view_gets_nothing_more() {
    let terminal = script("read go; echo after");
    let attachment = terminal.attach();
    terminal.detach(attachment.id);
    terminal.write(b"\n").unwrap();
    terminal.wait_exit(SOON).unwrap();
    assert!(attachment.events.try_iter().next().is_none());
}

#[test]
fn the_foreground_program_is_known_while_it_runs() {
    let terminal = bash();
    assert!(common::prompted(&terminal));
    assert_eq!(terminal.foreground(), None);
    terminal.write(b"sleep 30\n").unwrap();
    assert!(eventually(SOON, || terminal.foreground().is_some()));
    let foreground = terminal.foreground().unwrap();
    assert_ne!(foreground.pgid, terminal.pid());
    assert_eq!(foreground.name.as_deref(), Some("sleep"));
    terminal.stop(morgan_terminal::GRACE);
    assert!(terminal.exit().is_some());
}

#[test]
fn the_shell_starts_a_login_shell_and_keeps_running_without_a_view() {
    let terminal = program("/bin/sh", &["-c", "read line; echo got:$line"]);
    terminal.write(b"storefront\n").unwrap();
    let exit = terminal.wait_exit(SOON).unwrap();
    assert_eq!(exit.code, 0);
    assert!(terminal.screen_text().contains("got:storefront"));
}

#[test]
fn a_view_that_is_behind_pauses_the_pty_read_until_it_acknowledges() {
    use morgan_terminal::MAX_UNACKED;
    let terminal = script("head -c 3000000 /dev/zero | tr '\\0' x; exit 0");
    let attachment = terminal.attach();
    // Nothing is acknowledged: the reader stops after the view's allowance.
    assert!(eventually(SOON, || terminal.paused()));
    std::thread::sleep(std::time::Duration::from_millis(300));
    assert!(terminal.exit().is_none(), "the flood has not finished");
    let mut chunks = 0;
    while attachment.events.try_recv().is_ok() {
        chunks += 1;
    }
    assert_eq!(chunks, MAX_UNACKED);
    // Acknowledging lets the rest through, in order, to the end.
    let mut bytes = 0;
    terminal.ack(attachment.id, chunks);
    while let Ok(event) = attachment.events.recv_timeout(SOON) {
        match event {
            Event::Output(chunk) => {
                bytes += chunk.iter().filter(|byte| **byte == b'x').count();
                terminal.ack(attachment.id, 1);
            }
            Event::Exited(_) => break,
            Event::Resized(_) => {}
        }
    }
    assert!(bytes > 0);
    assert!(!terminal.paused());
}

#[test]
fn a_view_that_leaves_releases_a_paused_reader() {
    let terminal = script("head -c 3000000 /dev/zero | tr '\\0' x; exit 0");
    let attachment = terminal.attach();
    assert!(eventually(SOON, || terminal.paused()));
    terminal.detach(attachment.id);
    assert!(terminal.wait_exit(SOON).is_some());
}
