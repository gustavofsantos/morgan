//! One terminal: the PTY, its shell, and the live screen model. A reader thread feeds every chunk
//! to the model and to the attached views under one lock, so an attach sees the screen up to some
//! chunk and then every chunk after it, with no gap and no repeat. A waiter thread reaps the shell
//! and records its exit; the last screen stays.

use std::io::{Read, Write};
use std::num::NonZeroU16;
use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use portable_pty::{Child, MasterPty, PtySize, native_pty_system};

use crate::{Error, Options, Result, Size, process, spawn};

/// Largest chunk read from the PTY at once.
const CHUNK: usize = 16 * 1024;

/// Output chunks a view may have unacknowledged before the reader pauses (about 256 KB). xterm.js
/// acknowledges from its write callback, so a flood waits for the slowest view (#183).
pub const MAX_UNACKED: usize = 16;

/// How long the waiter lets the reader drain the last output before it records the exit.
const DRAIN: Duration = Duration::from_millis(250);

/// What an attached view receives after its snapshot, in order.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Event {
    /// Raw output, exactly as the program wrote it.
    Output(Vec<u8>),
    /// The PTY and the model changed size; later output is at this size.
    Resized(Size),
    /// The shell exited. Nothing follows.
    Exited(Exit),
}

/// How the shell ended.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Exit {
    /// The exit code; 1 when a signal ended it.
    pub code: u32,
    /// The signal's name when a signal ended it.
    pub signal: Option<String>,
}

/// A view's start: the screen now, then every later event.
#[derive(Debug)]
pub struct Attachment {
    pub id: u64,
    /// `state_formatted()`: escape sequences that redraw the screen in a fresh terminal.
    pub snapshot: Vec<u8>,
    pub events: Receiver<Event>,
}

/// A program other than the shell running in the foreground.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Foreground {
    /// Its process group.
    pub pgid: i32,
    /// Its short name (`vim`, `claude`), when the OS tells it.
    pub name: Option<String>,
}

struct Viewer {
    id: u64,
    sender: Sender<Event>,
    /// Output chunks sent and not yet acknowledged.
    unacked: usize,
}

struct Screen {
    parser: vt100::Parser,
    size: Size,
    viewers: Vec<Viewer>,
    next_viewer: u64,
    exit: Option<Exit>,
    /// Counts output chunks; a saver compares it to know whether the screen changed.
    chunks: u64,
}

impl Screen {
    fn broadcast(&mut self, event: &Event) {
        let output = matches!(event, Event::Output(_));
        self.viewers.retain_mut(|viewer| {
            let sent = viewer.sender.send(event.clone()).is_ok();
            viewer.unacked += usize::from(sent && output);
            sent
        });
    }

    fn congested(&self) -> bool {
        self.viewers
            .iter()
            .any(|viewer| viewer.unacked >= MAX_UNACKED)
    }
}

pub(crate) struct Shared {
    screen: Mutex<Screen>,
    exited: Condvar,
    /// Signalled when a view acknowledges or leaves, so a paused reader can go on.
    acked: Condvar,
    master: Mutex<Box<dyn MasterPty + Send>>,
    writer: Mutex<Box<dyn Write + Send>>,
    /// The shell's pid.
    pub(crate) pid: i32,
    /// The session the shell leads; the stop sweep's scope.
    pub(crate) session: Option<i32>,
}

/// A running or ended terminal. Cloning shares it.
#[derive(Clone)]
pub struct Terminal {
    pub(crate) shared: Arc<Shared>,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

fn cells(size: Size) -> Result<(NonZeroU16, NonZeroU16)> {
    let invalid = Error::Size {
        cols: size.cols,
        rows: size.rows,
    };
    match (NonZeroU16::new(size.rows), NonZeroU16::new(size.cols)) {
        (Some(rows), Some(cols)) => Ok((rows, cols)),
        _ => Err(invalid),
    }
}

fn pty_size(size: Size) -> PtySize {
    PtySize {
        rows: size.rows,
        cols: size.cols,
        pixel_width: 0,
        pixel_height: 0,
    }
}

fn pty_error(error: impl std::fmt::Display) -> Error {
    Error::Pty(error.to_string())
}

impl Terminal {
    /// Starts `options.program` in a new PTY.
    pub fn open(options: &Options) -> Result<Terminal> {
        let _span = tracing::info_span!(
            "terminal.open",
            cols = options.size.cols,
            rows = options.size.rows
        )
        .entered();
        let (rows, cols) = cells(options.size)?;
        if !options.folder.is_dir() {
            return Err(Error::Folder(options.folder.clone()));
        }
        let pair = native_pty_system()
            .openpty(pty_size(options.size))
            .map_err(pty_error)?;
        let child = pair
            .slave
            .spawn_command(spawn::command(options))
            .map_err(pty_error)?;
        // The slave stays open only in the child, so the reader sees the end when the shell exits.
        drop(pair.slave);
        let pid = child
            .process_id()
            .and_then(|pid| i32::try_from(pid).ok())
            .ok_or_else(|| Error::Pty("the shell has no pid".into()))?;
        let reader = pair.master.try_clone_reader().map_err(pty_error)?;
        let writer = pair.master.take_writer().map_err(pty_error)?;
        let shared = Arc::new(Shared {
            screen: Mutex::new(Screen {
                parser: vt100::Parser::new(rows, cols, options.scrollback),
                size: options.size,
                viewers: Vec::new(),
                next_viewer: 0,
                exit: None,
                chunks: 0,
            }),
            exited: Condvar::new(),
            acked: Condvar::new(),
            master: Mutex::new(pair.master),
            writer: Mutex::new(writer),
            pid,
            session: process::led_session(pid),
        });
        let (drained, drained_rx) = channel();
        let for_reader = Arc::clone(&shared);
        std::thread::Builder::new()
            .name("terminal-read".into())
            .spawn(move || read_loop(&for_reader, reader, &drained))?;
        let for_waiter = Arc::clone(&shared);
        std::thread::Builder::new()
            .name("terminal-wait".into())
            .spawn(move || wait_loop(&for_waiter, child, &drained_rx))?;
        tracing::info!(target: "terminal", "opened");
        Ok(Terminal { shared })
    }

    /// Writes input bytes to the program.
    pub fn write(&self, bytes: &[u8]) -> Result<()> {
        if self.exit().is_some() {
            return Err(Error::Exited);
        }
        let mut writer = lock(&self.shared.writer);
        writer.write_all(bytes)?;
        writer.flush()?;
        Ok(())
    }

    /// Resizes the PTY and the model together, under the lock the reader feeds the model with,
    /// so output read after the resize is parsed at the new size.
    pub fn resize(&self, size: Size) -> Result<()> {
        let (rows, cols) = cells(size)?;
        let mut screen = lock(&self.shared.screen);
        if screen.size == size {
            return Ok(());
        }
        lock(&self.shared.master)
            .resize(pty_size(size))
            .map_err(pty_error)?;
        screen.parser.screen_mut().set_size(rows, cols);
        screen.size = size;
        screen.broadcast(&Event::Resized(size));
        tracing::debug!(target: "terminal", cols = size.cols, rows = size.rows, "resized");
        Ok(())
    }

    /// The screen now and every later event, with no gap and no repeat. An ended terminal sends
    /// its exit right after the snapshot.
    pub fn attach(&self) -> Attachment {
        let (sender, events) = channel();
        let mut screen = lock(&self.shared.screen);
        let snapshot = screen.parser.screen().state_formatted().into_bytes();
        if let Some(exit) = &screen.exit {
            let _ = sender.send(Event::Exited(exit.clone()));
        }
        let id = screen.next_viewer;
        screen.next_viewer += 1;
        screen.viewers.push(Viewer {
            id,
            sender,
            unacked: 0,
        });
        Attachment {
            id,
            snapshot,
            events,
        }
    }

    /// Stops sending events to a view.
    pub fn detach(&self, id: u64) {
        lock(&self.shared.screen)
            .viewers
            .retain(|viewer| viewer.id != id);
        self.shared.acked.notify_all();
    }

    /// A view finished writing `chunks` output chunks (xterm.js's write callback). While any view
    /// has [`MAX_UNACKED`] chunks outstanding the PTY is not read, so a flood never freezes the
    /// board; the slowest view sets the pace.
    pub fn ack(&self, id: u64, chunks: usize) {
        let mut screen = lock(&self.shared.screen);
        if let Some(viewer) = screen.viewers.iter_mut().find(|viewer| viewer.id == id) {
            viewer.unacked = viewer.unacked.saturating_sub(chunks);
        }
        drop(screen);
        self.shared.acked.notify_all();
    }

    /// Whether the reader is paused for a view that is behind.
    pub fn paused(&self) -> bool {
        lock(&self.shared.screen).congested()
    }

    /// The screen as escape sequences, as [`Terminal::attach`] sends it (the last screen once ended).
    pub fn state_formatted(&self) -> Vec<u8> {
        lock(&self.shared.screen)
            .parser
            .screen()
            .state_formatted()
            .into_bytes()
    }

    /// The screen as escape sequences with the number of output chunks it has parsed, read
    /// together: a saver writes the screen only when the count moved since its last save.
    pub fn screen_state(&self) -> (u64, Vec<u8>) {
        let screen = lock(&self.shared.screen);
        let formatted = screen.parser.screen().state_formatted().into_bytes();
        (screen.chunks, formatted)
    }

    /// The visible screen as plain text.
    pub fn screen_text(&self) -> String {
        lock(&self.shared.screen).parser.screen().contents()
    }

    pub fn size(&self) -> Size {
        lock(&self.shared.screen).size
    }

    /// How the shell ended; `None` while it runs.
    pub fn exit(&self) -> Option<Exit> {
        lock(&self.shared.screen).exit.clone()
    }

    /// Waits up to `timeout` for the shell to end.
    pub fn wait_exit(&self, timeout: Duration) -> Option<Exit> {
        let deadline = Instant::now() + timeout;
        let mut screen = lock(&self.shared.screen);
        while screen.exit.is_none() {
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return None;
            }
            screen = self
                .shared
                .exited
                .wait_timeout(screen, left)
                .unwrap_or_else(PoisonError::into_inner)
                .0;
        }
        screen.exit.clone()
    }

    /// The program in the foreground when it is not the shell (`tcgetpgrp` on the PTY).
    pub fn foreground(&self) -> Option<Foreground> {
        if self.exit().is_some() {
            return None;
        }
        let pgid = lock(&self.shared.master).process_group_leader()?;
        (pgid != self.shared.pid).then(|| Foreground {
            pgid,
            name: process::name(pgid),
        })
    }

    /// The shell's pid.
    pub fn pid(&self) -> i32 {
        self.shared.pid
    }

    pub(crate) fn foreground_group(&self) -> Option<i32> {
        lock(&self.shared.master).process_group_leader()
    }
}

fn read_loop(shared: &Shared, mut reader: Box<dyn Read + Send>, drained: &Sender<()>) {
    let mut buffer = vec![0u8; CHUNK];
    let mut bytes = 0usize;
    loop {
        let read = match reader.read(&mut buffer) {
            Ok(0) | Err(_) => break,
            Ok(read) => read,
        };
        bytes += read;
        let chunk = &buffer[..read];
        let mut screen = lock(&shared.screen);
        screen.parser.process(chunk);
        screen.chunks += 1;
        screen.broadcast(&Event::Output(chunk.to_vec()));
        // Wait for the slowest view without the lock (the wait releases it), so attach, resize,
        // detach and ack still run. A view that leaves wakes the wait.
        while screen.congested() && screen.exit.is_none() {
            screen = shared
                .acked
                .wait_timeout(screen, Duration::from_millis(250))
                .unwrap_or_else(PoisonError::into_inner)
                .0;
        }
    }
    tracing::debug!(target: "terminal", bytes, "output ended");
    let _ = drained.send(());
}

fn wait_loop(shared: &Shared, mut child: Box<dyn Child + Send + Sync>, drained: &Receiver<()>) {
    let started = Instant::now();
    let status = child.wait();
    // Let the reader hand over the last output first; a background job that still holds the PTY
    // open must not hold the exit back.
    let _ = drained.recv_timeout(DRAIN);
    let exit = match status {
        Ok(status) => Exit {
            code: status.exit_code(),
            signal: status.signal().map(str::to_owned),
        },
        Err(_) => Exit {
            code: 1,
            signal: None,
        },
    };
    tracing::info!(
        target: "terminal",
        code = exit.code,
        signalled = exit.signal.is_some(),
        ran_ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX),
        "exited"
    );
    let mut screen = lock(&shared.screen);
    screen.broadcast(&Event::Exited(exit.clone()));
    screen.exit = Some(exit);
    shared.exited.notify_all();
}
