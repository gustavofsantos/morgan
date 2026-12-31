//! What is said to the runs that go on: stop, yes or no, and which of them wait.

use std::sync::atomic::Ordering;
use std::thread;
use std::time::{Duration, Instant};

use morgan_issues_model::{Auth, AutomationRun, ErrorCode, Failure};

use crate::history;
use crate::refusal::{owner, refused};
use crate::runner::Runner;

impl Runner {
    /// The runs that wait for the owner's answer.
    pub(crate) fn waiting(&self) -> Vec<AutomationRun> {
        let active = self.locked();
        let waiting = active.iter().filter(|one| one.desk.waiting());
        let runs = waiting.filter_map(|one| history::get(&self.means.dir, &one.run));
        runs.filter(|run| run.question.is_some()).collect()
    }

    pub(crate) fn stop(&self, auth: &Auth, run: &str) -> Result<(), Failure> {
        owner(auth, "stops a run")?;
        let active = self.locked();
        let found = active
            .iter()
            .find(|one| one.run == run)
            .ok_or_else(|| refused(ErrorCode::NotFound, format!("run `{run}` is not running")))?;
        found.stop.store(true, Ordering::SeqCst);
        Ok(())
    }

    /// Gives a waiting run its answer. `question` is the number it asked under.
    pub(crate) fn reply(
        &self,
        auth: &Auth,
        run: &str,
        question: u32,
        yes: bool,
    ) -> Result<(), Failure> {
        owner(auth, "answers a run")?;
        let active = self.locked();
        let found = active.iter().find(|one| one.run == run);
        if found.is_some_and(|one| one.desk.answer(question, yes)) {
            return Ok(());
        }
        let gone = "that question is not waiting any more".to_owned();
        Err(refused(ErrorCode::NotFound, gone))
    }

    /// Stops every run and waits a moment for them to end, so that no program is left behind.
    pub fn stop_all(&self) {
        for one in self.locked().iter() {
            one.stop.store(true, Ordering::SeqCst);
        }
        let began = Instant::now();
        while !self.locked().is_empty() && began.elapsed() < Duration::from_secs(5) {
            thread::sleep(Duration::from_millis(10));
        }
    }
}
