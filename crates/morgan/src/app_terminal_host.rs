//! Running terminals for the board (#183). The row (`app_terminals.rs`) is what a `terminal` node
//! points at; this is the process behind it: start, input, resize, stop, and the stream a view
//! attaches to. The webview names a terminal and a grid, never a program, arguments or
//! environment: the core starts the person's own shell in the row's folder (`morgan-terminal`).
//!
//! A view attaches with a subscription id it chose. It gets frames in order: the screen snapshot,
//! then raw output, resizes and the exit. It acknowledges output chunks as it writes them, and the
//! PTY is not read while any view is behind. Telemetry here counts frames and bytes, never content.

use std::collections::HashMap;
use std::sync::Mutex;

use morgan_core::terminals::{TerminalRow, TerminalState};
use morgan_terminal::{Attachment, Event, GRACE, Options, Size, Terminal, Terminals};
use serde::Serialize;

use super::{AppState, TerminalInfo, lock};

/// What the stream's frames look like on the wire: one tag byte, then the payload. The same bytes
/// go over a Tauri channel (raw) and the dev bridge (base64 in a server-sent event).
pub(crate) mod frame {
    use morgan_terminal::Event;

    /// The screen as escape sequences that redraw it in a fresh terminal.
    pub(crate) const SNAPSHOT: u8 = 0;
    /// Raw output, exactly as the program wrote it.
    pub(crate) const OUTPUT: u8 = 1;
    /// The grid changed: cols then rows, two bytes each, big endian.
    pub(crate) const RESIZED: u8 = 2;
    /// The shell ended: the exit code (four bytes, big endian), then the signal's name if any.
    pub(crate) const EXITED: u8 = 3;

    fn tagged(tag: u8, payload: &[u8]) -> Vec<u8> {
        let mut frame = Vec::with_capacity(payload.len() + 1);
        frame.push(tag);
        frame.extend_from_slice(payload);
        frame
    }

    pub(crate) fn snapshot(bytes: &[u8]) -> Vec<u8> {
        tagged(SNAPSHOT, bytes)
    }

    pub(crate) fn event(event: &Event) -> Vec<u8> {
        match event {
            Event::Output(bytes) => tagged(OUTPUT, bytes),
            Event::Resized(size) => {
                let [c0, c1] = size.cols.to_be_bytes();
                let [r0, r1] = size.rows.to_be_bytes();
                tagged(RESIZED, &[c0, c1, r0, r1])
            }
            Event::Exited(exit) => {
                let mut payload = exit.code.to_be_bytes().to_vec();
                payload.extend_from_slice(exit.signal.as_deref().unwrap_or_default().as_bytes());
                tagged(EXITED, &payload)
            }
        }
    }
}

#[path = "app_terminal_lifecycle.rs"]
pub(crate) mod lifecycle;

/// The terminals the app runs, and the views attached to them.
#[derive(Default)]
pub(crate) struct TerminalHost {
    terminals: Terminals,
    /// Subscription id → the terminal and the viewer id it attached as.
    views: Mutex<HashMap<String, (Terminal, u64)>>,
    /// Where each terminal's periodic screen save is up to (#186).
    saved: lifecycle::Saved,
}

/// What the canvas paints for a terminal below 50% zoom: its last lines and its title.
#[derive(Debug, Serialize, PartialEq, Eq)]
pub(crate) struct TerminalPreview {
    title: String,
    lines: Vec<String>,
}

/// Lines the preview keeps.
const PREVIEW_LINES: usize = 24;

/// The last lines of a screen, without the empty ones at the bottom.
pub(crate) fn preview_lines(text: &str) -> Vec<String> {
    let mut lines: Vec<String> = text
        .lines()
        .map(|line| line.trim_end().to_owned())
        .collect();
    while lines.last().is_some_and(String::is_empty) {
        lines.pop();
    }
    let skip = lines.len().saturating_sub(PREVIEW_LINES);
    lines.split_off(skip)
}

/// What a view reads from: the terminal and its attachment.
pub(crate) struct View {
    pub(crate) terminal: Terminal,
    pub(crate) attachment: Attachment,
}

/// Sends the snapshot, then every event in order, to `send` until it returns false, the terminal
/// exits or the view detaches. Blocking: run it on a blocking thread. Always detaches at the end.
pub(crate) fn pump(view: View, mut send: impl FnMut(Vec<u8>) -> bool) {
    let View {
        terminal,
        attachment,
    } = view;
    let mut frames = 0u64;
    let mut bytes = 0u64;
    let mut deliver = |frame: Vec<u8>| {
        frames += 1;
        bytes += frame.len() as u64;
        send(frame)
    };
    if deliver(frame::snapshot(&attachment.snapshot)) {
        while let Ok(event) = attachment.events.recv() {
            let ended = matches!(event, Event::Exited(_));
            if !deliver(frame::event(&event)) || ended {
                break;
            }
        }
    }
    terminal.detach(attachment.id);
    tracing::debug!(target: "terminal", frames, bytes, "view ended");
}

fn to_size(cols: u16, rows: u16) -> Size {
    Size { cols, rows }
}

/// Input arrives as text; `binary` marks xterm.js's binary strings (mouse reports), one byte per
/// character.
pub(crate) fn input_bytes(data: &str, binary: bool) -> Vec<u8> {
    if binary {
        data.chars()
            .map(|c| u8::try_from(u32::from(c)).unwrap_or(b'?'))
            .collect()
    } else {
        data.as_bytes().to_vec()
    }
}

/// Links a terminal may open: web pages and mail, with nothing a program could use to run
/// something (no `file:`, no custom schemes), and no control characters.
pub(crate) fn link_allowed(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    let scheme = ["http://", "https://", "mailto:"]
        .iter()
        .any(|scheme| lower.starts_with(scheme));
    scheme && !url.chars().any(|c| c.is_control() || c.is_whitespace())
}

#[cfg(feature = "gui")]
fn open_in_browser(url: &str) -> Result<(), String> {
    open::that_detached(url).map_err(|error| error.to_string())
}

#[cfg(not(feature = "gui"))]
fn open_in_browser(_url: &str) -> Result<(), String> {
    Err("links open from the desktop app".to_owned())
}

impl AppState {
    /// Opens a link a terminal printed (OSC 8 or a detected URL) in the default browser, through
    /// the core, never inside the webview.
    pub(crate) fn terminal_open_link(&self, url: String) -> Result<(), String> {
        let url = url.trim();
        if !link_allowed(url) {
            return Err("only web and mail links open from a terminal".to_owned());
        }
        open_in_browser(url)
    }

    fn terminal_row(&self, id: &str) -> Result<TerminalRow, String> {
        lock(self)?.store.terminal(id).map_err(|e| e.to_string())
    }

    fn running_terminal(&self, id: &str) -> Result<Terminal, String> {
        self.terminal_host
            .terminals
            .get(id)
            .filter(|terminal| terminal.exit().is_none())
            .ok_or_else(|| "the terminal is not running".to_owned())
    }

    /// Records an ending the process reached on its own, once, so the row says how it ended and
    /// keeps the last screen. Cheap when nothing changed.
    fn reconcile_terminal(&self, id: &str) -> Result<TerminalRow, String> {
        let row = self.terminal_row(id)?;
        let Some(terminal) = self.terminal_host.terminals.get(id) else {
            return Ok(row);
        };
        let Some(exit) = terminal.exit() else {
            return Ok(row);
        };
        if row.state != TerminalState::Running {
            return Ok(row);
        }
        let screen = String::from_utf8_lossy(&terminal.state_formatted()).into_owned();
        let mut core = lock(self)?;
        core.store
            .end_terminal(
                id,
                TerminalState::Exited,
                Some(i64::from(exit.code)),
                &screen,
            )
            .map_err(|e| e.to_string())?;
        core.store.terminal(id).map_err(|e| e.to_string())
    }

    pub(crate) fn terminal_info(&self, terminal_id: String) -> Result<TerminalInfo, String> {
        self.reconcile_terminal(&terminal_id)
            .map(TerminalInfo::from)
    }

    /// Starts the person's shell in the row's folder. Refuses a terminal that is running.
    pub(crate) fn terminal_start(
        &self,
        terminal_id: String,
        cols: u16,
        rows: u16,
    ) -> Result<TerminalInfo, String> {
        self.reconcile_terminal(&terminal_id)?;
        let row = self.terminal_row(&terminal_id)?;
        let options = Options::shell(&row.folder, to_size(cols, rows));
        self.terminal_host
            .terminals
            .open(&terminal_id, &options)
            .map_err(|e| e.to_string())?;
        lock(self)?
            .store
            .start_terminal(&terminal_id, cols, rows)
            .map(TerminalInfo::from)
            .map_err(|e| e.to_string())
    }

    /// Registers a view on a running terminal under the id the view chose.
    pub(crate) fn terminal_attach(
        &self,
        terminal_id: &str,
        subscription_id: &str,
    ) -> Result<View, String> {
        let terminal = self
            .terminal_host
            .terminals
            .get(terminal_id)
            .ok_or_else(|| "the terminal was not started".to_owned())?;
        let attachment = terminal.attach();
        self.terminal_host
            .views
            .lock()
            .map_err(|_| "terminal views lock poisoned".to_owned())?
            .insert(
                subscription_id.to_owned(),
                (terminal.clone(), attachment.id),
            );
        Ok(View {
            terminal,
            attachment,
        })
    }

    /// Ends a view's stream; unknown ids are ignored, since it may have ended already.
    pub(crate) fn terminal_detach(&self, subscription_id: String) -> Result<(), String> {
        let view = self
            .terminal_host
            .views
            .lock()
            .map_err(|_| "terminal views lock poisoned".to_owned())?
            .remove(&subscription_id);
        if let Some((terminal, viewer)) = view {
            terminal.detach(viewer);
        }
        Ok(())
    }

    /// The view wrote `chunks` output chunks: the PTY may be read again.
    pub(crate) fn terminal_ack(&self, subscription_id: String, chunks: u32) -> Result<(), String> {
        let views = self
            .terminal_host
            .views
            .lock()
            .map_err(|_| "terminal views lock poisoned".to_owned())?;
        if let Some((terminal, viewer)) = views.get(&subscription_id) {
            terminal.ack(*viewer, chunks as usize);
        }
        Ok(())
    }

    pub(crate) fn terminal_input(
        &self,
        terminal_id: String,
        data: String,
        binary: bool,
    ) -> Result<(), String> {
        self.running_terminal(&terminal_id)?
            .write(&input_bytes(&data, binary))
            .map_err(|e| e.to_string())
    }

    pub(crate) fn terminal_resize(
        &self,
        terminal_id: String,
        cols: u16,
        rows: u16,
    ) -> Result<(), String> {
        self.running_terminal(&terminal_id)?
            .resize(to_size(cols, rows))
            .map_err(|e| e.to_string())
    }

    /// SIGHUP, a short grace, then SIGKILL to what is left in the terminal's session.
    pub(crate) fn terminal_stop(&self, terminal_id: String) -> Result<TerminalInfo, String> {
        self.running_terminal(&terminal_id)?;
        self.terminal_host
            .terminals
            .stop(&terminal_id, GRACE)
            .map_err(|e| e.to_string())?;
        if let Some(terminal) = self.terminal_host.terminals.get(&terminal_id) {
            terminal.wait_exit(GRACE);
        }
        self.reconcile_terminal(&terminal_id)
            .map(TerminalInfo::from)
    }

    /// The last lines of the screen and the title: live while it runs, the saved screen after.
    pub(crate) fn terminal_preview(&self, terminal_id: String) -> Result<TerminalPreview, String> {
        let row = self.reconcile_terminal(&terminal_id)?;
        let live = self.terminal_host.terminals.get(&terminal_id);
        let text = match (&live, &row.last_screen) {
            (Some(terminal), _) => terminal.screen_text(),
            (None, Some(saved)) => {
                morgan_terminal::plain_text(saved.as_bytes(), to_size(row.cols, row.rows))
            }
            (None, None) => String::new(),
        };
        Ok(TerminalPreview {
            title: row.title,
            lines: preview_lines(&text),
        })
    }

    #[cfg(feature = "gui")]
    /// Quitting: every terminal stops in one grace period and its row says it was stopped by the
    /// quit, with the last screen.
    pub(crate) fn stop_terminals(&self) {
        let stopped = self.terminal_host.terminals.stop_all(GRACE);
        let Ok(mut core) = lock(self) else { return };
        for (id, _) in stopped {
            let screen = self
                .terminal_host
                .terminals
                .get(&id)
                .map(|terminal| String::from_utf8_lossy(&terminal.state_formatted()).into_owned())
                .unwrap_or_default();
            if let Err(error) =
                core.store
                    .end_terminal(&id, TerminalState::StoppedByQuit, None, &screen)
            {
                tracing::warn!(%error, "could not record a stopped terminal");
            }
        }
    }
}

/// `terminal_attach`: the desktop WebView's end of the stream, raw bytes over a Tauri channel.
#[cfg(feature = "gui")]
pub(crate) mod channel {
    use tauri::{
        State,
        ipc::{Channel, InvokeResponseBody},
    };

    use super::pump;
    use crate::app::AppState;

    /// Sends the snapshot, then every event in order, as raw frames (see [`super::frame`]), until
    /// the WebView stops listening, calls `terminal_detach`, or the terminal exits. The call stays
    /// pending while the view is attached. It never holds the store lock while waiting.
    #[tauri::command]
    pub(crate) async fn terminal_attach(
        state: State<'_, AppState>,
        terminal_id: String,
        subscription_id: String,
        on_event: Channel<InvokeResponseBody>,
    ) -> Result<(), String> {
        let view = state.terminal_attach(&terminal_id, &subscription_id)?;
        tauri::async_runtime::spawn_blocking(move || {
            pump(view, |frame| {
                on_event.send(InvokeResponseBody::Raw(frame)).is_ok()
            });
        })
        .await
        .map_err(|error| error.to_string())?;
        state.terminal_detach(subscription_id)?;
        state.terminal_info(terminal_id).map(|_| ())
    }
}

#[cfg(test)]
#[path = "app_terminal_host_tests.rs"]
mod tests;
