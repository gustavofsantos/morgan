//! Stopping a terminal (owner decision: no terminal outlives the app). SIGHUP to the shell and the
//! foreground group, as closing a desktop terminal window does; a short grace so programs like
//! Claude Code save their state; then SIGKILL to every process still in the terminal's session,
//! `nohup` jobs and SIGHUP-ignoring ones included. Processes that started their own session
//! (daemons) are not touched. Closing the master is not enough: the reader holds a clone of it.

use std::time::{Duration, Instant};

use crate::process;
use crate::terminal::{Exit, Terminal};

/// How long programs get between SIGHUP and SIGKILL.
pub const GRACE: Duration = Duration::from_millis(500);

/// How often the grace period checks whether the session is empty.
const POLL: Duration = Duration::from_millis(20);

/// How long a stop waits for the waiter thread to record the exit after the sweep.
const REAP: Duration = Duration::from_secs(2);

/// What a stop did.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StopReport {
    /// Processes that were still in the session after the grace and got SIGKILL.
    pub killed: usize,
    /// How the shell ended; `None` if it was not reaped in time.
    pub exit: Option<Exit>,
}

impl Terminal {
    /// Stops the shell and everything left in its session. A terminal that already ended is left
    /// as it is.
    pub fn stop(&self, grace: Duration) -> StopReport {
        if let Some(exit) = self.exit() {
            return StopReport {
                killed: 0,
                exit: Some(exit),
            };
        }
        let _span = tracing::info_span!("terminal.stop").entered();
        let started = Instant::now();
        let pid = self.shared.pid;
        process::signal(pid, process::SIGHUP);
        if let Some(group) = self.foreground_group().filter(|group| *group != pid) {
            process::signal_group(group, process::SIGHUP);
        }
        let killed = match self.shared.session {
            Some(session) => sweep(session, grace),
            None => {
                // No session to sweep: the shell alone gets the hard stop.
                if self.wait_exit(grace).is_none() {
                    process::signal(pid, process::SIGKILL);
                }
                0
            }
        };
        let exit = self.wait_exit(REAP);
        tracing::info!(
            target: "terminal",
            killed,
            took_ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX),
            "stopped"
        );
        StopReport { killed, exit }
    }
}

/// Waits up to `grace` for the session to empty, then kills what is left. Returns how many.
fn sweep(session: i32, grace: Duration) -> usize {
    let deadline = Instant::now() + grace;
    loop {
        let members = process::session_members(session);
        if members.is_empty() {
            return 0;
        }
        if Instant::now() >= deadline {
            for pid in &members {
                process::signal(*pid, process::SIGKILL);
            }
            return members.len();
        }
        std::thread::sleep(POLL);
    }
}
