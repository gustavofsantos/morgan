//! The app's terminals by id, and stopping them all when the app quits.

use std::collections::HashMap;
use std::sync::{Mutex, PoisonError};
use std::time::Duration;

use crate::{Error, Options, Result, StopReport, Terminal};

/// Every terminal the app opened, keyed by its `terminals` row id.
#[derive(Default)]
pub struct Terminals {
    open: Mutex<HashMap<String, Terminal>>,
}

impl Terminals {
    pub fn new() -> Self {
        Self::default()
    }

    /// Opens a terminal under `id`. Refuses an id whose terminal still runs; an ended one is
    /// replaced (a restart).
    pub fn open(&self, id: &str, options: &Options) -> Result<Terminal> {
        let mut open = self.open.lock().unwrap_or_else(PoisonError::into_inner);
        if open
            .get(id)
            .is_some_and(|terminal| terminal.exit().is_none())
        {
            return Err(Error::Running(id.to_owned()));
        }
        let terminal = Terminal::open(options)?;
        open.insert(id.to_owned(), terminal.clone());
        Ok(terminal)
    }

    pub fn get(&self, id: &str) -> Option<Terminal> {
        self.open
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .get(id)
            .cloned()
    }

    /// Stops the terminal `id` (see [`Terminal::stop`]); it stays listed with its last screen.
    pub fn stop(&self, id: &str, grace: Duration) -> Result<StopReport> {
        let terminal = self.get(id).ok_or_else(|| Error::Missing(id.to_owned()))?;
        Ok(terminal.stop(grace))
    }

    /// The ids of every terminal opened in this app, running or ended, sorted.
    pub fn ids(&self) -> Vec<String> {
        let open = self.open.lock().unwrap_or_else(PoisonError::into_inner);
        let mut ids: Vec<String> = open.keys().cloned().collect();
        ids.sort();
        ids
    }

    /// The ids of the terminals still running.
    pub fn running(&self) -> Vec<String> {
        let open = self.open.lock().unwrap_or_else(PoisonError::into_inner);
        let mut ids: Vec<String> = open
            .iter()
            .filter(|(_, terminal)| terminal.exit().is_none())
            .map(|(id, _)| id.clone())
            .collect();
        ids.sort();
        ids
    }

    /// Stops every running terminal at once, so quitting waits one grace period, not one each.
    pub fn stop_all(&self, grace: Duration) -> Vec<(String, StopReport)> {
        let running: Vec<(String, Terminal)> = self
            .running()
            .into_iter()
            .filter_map(|id| self.get(&id).map(|terminal| (id, terminal)))
            .collect();
        let _span = tracing::info_span!("terminal.stop_all", count = running.len()).entered();
        std::thread::scope(|scope| {
            let stops: Vec<_> = running
                .iter()
                .map(|(id, terminal)| scope.spawn(move || (id.clone(), terminal.stop(grace))))
                .collect();
            stops
                .into_iter()
                .filter_map(|stop| stop.join().ok())
                .collect()
        })
    }
}
