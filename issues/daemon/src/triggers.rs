//! Telling the automations of what starts one: an issue that entered a column, and the time.

use std::sync::{Arc, Mutex, PoisonError};
use std::thread;
use std::time::Duration;

use morgan_issues_automation::Runner;
use morgan_issues_core::Core;
use morgan_issues_model::{Auth, Card, Command, Read, Reply, Write};

/// Often enough to be within the minute a schedule names.
const TICK: Duration = Duration::from_secs(5);

/// Ends once the runner is gone.
pub(crate) fn keep_time(runner: &Arc<Runner>) {
    let runner = Arc::downgrade(runner);
    thread::spawn(move || {
        while let Some(runner) = runner.upgrade() {
            runner.tick();
            drop(runner);
            thread::sleep(TICK);
        }
    });
}

/// Writes, then says which issues it put in a column. What a run writes does not come this way.
pub(crate) fn written(core: &Mutex<Core>, runner: &Runner, auth: Auth, write: Write) -> Reply {
    let places = matches!(write, Write::MoveIssue { .. } | Write::CreateIssue(_));
    let by_agent = auth != Auth::Owner;
    let mut core = core.lock().unwrap_or_else(PoisonError::into_inner);
    let before = places.then(|| cards(&mut core));
    let reply = core.run(Command::Write(auth, write));
    let Some(before) = before.filter(|_| matches!(reply, Reply::Done(_))) else {
        return reply;
    };
    let entered: Vec<Card> = cards(&mut core)
        .into_iter()
        .filter(|card| {
            !before.iter().any(|was| {
                was.key == card.key && was.board == card.board && was.column == card.column
            })
        })
        .collect();
    // A run reads the tracker as it starts.
    drop(core);
    for card in entered {
        runner.entered(card.key, &card.board, &card.column, by_agent);
    }
    reply
}

/// Every issue on a board.
fn cards(core: &mut Core) -> Vec<Card> {
    let reply = core.run(Command::Read(Read::Search(String::new())));
    if let Reply::Issues(cards) = reply {
        cards
    } else {
        Vec::new()
    }
}
