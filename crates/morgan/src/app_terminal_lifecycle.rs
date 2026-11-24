//! How a terminal ends (#186): no terminal outlives the app, and the person never loses a running
//! program by accident. While terminals run, the app saves each one's screen every few seconds (so
//! a crash leaves a recent one), records an exit the shell reached by itself, and stops a terminal
//! whose node was removed by any writer (an agent's removal included). Removing a node, or quitting,
//! while a program other than the shell runs in the foreground asks first: this module says which.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Duration;

use morgan_core::terminals::TerminalState;
use morgan_terminal::GRACE;
use serde::Serialize;

use super::{AppState, lock};

/// How often running terminals' screens are saved, when their output changed.
pub(crate) const SAVE_EVERY: Duration = Duration::from_secs(5);

/// The output count each terminal's saved screen was taken at.
#[derive(Default)]
pub(crate) struct Saved(Mutex<HashMap<String, u64>>);

impl Saved {
    /// Whether a screen taken at `chunks` is newer than the one saved for `id`; records it if so.
    fn advance(&self, id: &str, chunks: u64) -> bool {
        let mut saved = self
            .0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if saved.get(id) == Some(&chunks) {
            return false;
        }
        saved.insert(id.to_owned(), chunks);
        true
    }
}

/// A terminal running a program other than its shell: what removing it or quitting would stop.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub(crate) struct TerminalProgram {
    pub(crate) id: String,
    title: String,
    /// The foreground program's name (`claude`, `vim`), or `a program` when the OS does not say.
    pub(crate) program: String,
}

/// What a held-back quit tells the UI: the active agent runs and the busy terminals.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub(crate) struct QuitHold {
    pub(crate) runs: usize,
    pub(crate) terminals: Vec<TerminalProgram>,
}

/// What one save tick did.
#[derive(Debug, Default, PartialEq, Eq)]
pub(crate) struct Tick {
    pub(crate) saved: usize,
    pub(crate) stopped: usize,
}

impl AppState {
    /// The terminals among `terminal_ids` running a program other than their shell. Ids that are
    /// unknown, not started, ended or idle at a prompt are left out.
    pub(crate) fn terminal_programs(
        &self,
        terminal_ids: Vec<String>,
    ) -> Result<Vec<TerminalProgram>, String> {
        let mut busy = Vec::new();
        for id in terminal_ids {
            let Some(foreground) = self
                .terminal_host
                .terminals
                .get(&id)
                .and_then(|terminal| terminal.foreground())
            else {
                continue;
            };
            let title = self.terminal_row(&id)?.title;
            let program = foreground.name.unwrap_or_else(|| "a program".to_owned());
            busy.push(TerminalProgram { id, title, program });
        }
        Ok(busy)
    }

    /// Whether a quit must ask first, and about what: active runs and busy terminals. Terminals
    /// at a prompt stop without asking.
    #[cfg_attr(not(feature = "gui"), allow(dead_code))]
    pub(crate) fn quit_hold(&self) -> Option<QuitHold> {
        let running = self.terminal_host.terminals.running();
        let terminals = self.terminal_programs(running).unwrap_or_default();
        let runs = self.runs.running().len();
        (runs > 0 || !terminals.is_empty()).then_some(QuitHold { runs, terminals })
    }

    /// The screen to show for a terminal as escape sequences: live while its process is in this
    /// app, else the screen its row saved; `None` when none was saved (a crash before a save).
    pub(crate) fn terminal_screen(&self, terminal_id: String) -> Result<Option<String>, String> {
        let row = self.reconcile_terminal(&terminal_id)?;
        let live = self.terminal_host.terminals.get(&terminal_id);
        Ok(match live {
            Some(terminal) => {
                Some(String::from_utf8_lossy(&terminal.state_formatted()).into_owned())
            }
            None => row.last_screen,
        })
    }

    /// One pass over the app's terminals: record exits, save changed screens, stop the ones whose
    /// node is gone. Runs every [`SAVE_EVERY`] on a thread of its own.
    pub(crate) fn tend_terminals(&self) -> Tick {
        let mut tick = Tick::default();
        for id in self.terminal_host.terminals.ids() {
            match self.tend_terminal(&id) {
                Ok(Tended::Saved) => tick.saved += 1,
                Ok(Tended::Stopped) => tick.stopped += 1,
                Ok(Tended::Unchanged) => {}
                Err(error) => tracing::warn!(%error, "could not tend a terminal"),
            }
        }
        if tick != Tick::default() {
            tracing::debug!(target: "terminal", saved = tick.saved, stopped = tick.stopped, "tended");
        }
        tick
    }

    fn tend_terminal(&self, id: &str) -> Result<Tended, String> {
        let row = self.reconcile_terminal(id)?;
        if row.state != TerminalState::Running {
            return Ok(Tended::Unchanged);
        }
        let Some(terminal) = self.terminal_host.terminals.get(id) else {
            return Ok(Tended::Unchanged);
        };
        if row.archived_at.is_some() {
            // Its node was removed (by the person elsewhere, or an agent): no hidden process runs on.
            terminal.stop(GRACE);
            self.reconcile_terminal(id)?;
            return Ok(Tended::Stopped);
        }
        let (chunks, screen) = terminal.screen_state();
        if !self.terminal_host.saved.advance(id, chunks) {
            return Ok(Tended::Unchanged);
        }
        let screen = String::from_utf8_lossy(&screen);
        lock(self)?
            .store
            .save_terminal_screen(id, &screen)
            .map_err(|error| error.to_string())?;
        Ok(Tended::Saved)
    }
}

enum Tended {
    Unchanged,
    Saved,
    Stopped,
}

/// Runs `tend` (the app's [`AppState::tend_terminals`]) every [`SAVE_EVERY`] for as long as the
/// process runs: the desktop app and the browser dev bridge both start it.
pub(crate) fn spawn_tending(tend: impl Fn() + Send + 'static) {
    let spawned = std::thread::Builder::new()
        .name("terminal-tend".into())
        .spawn(move || {
            loop {
                std::thread::sleep(SAVE_EVERY);
                tend();
            }
        });
    if let Err(error) = spawned {
        tracing::warn!(%error, "could not start saving terminal screens");
    }
}

#[cfg(test)]
#[path = "app_terminal_lifecycle_tests.rs"]
mod tests;
