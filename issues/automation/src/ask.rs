//! Asking the owner for a yes or no. The question is told on the issue, and answered on the run.

use std::sync::PoisonError;
use std::sync::atomic::Ordering;
use std::thread;

use morgan_issues_model::{BODY_MAX, RunQuestion};

use crate::cut::cut;
use crate::describe::asked;
use crate::engine::Session;
use crate::halt::Halt;
use crate::runner::POLL;

impl Session<'_> {
    pub(crate) fn ask(&self, question: &str) -> Result<bool, Halt> {
        let key = self.on_issue()?;
        // Steps started together take turns: a run waits on one question at a time.
        let _turn = self.asking.lock().unwrap_or_else(PoisonError::into_inner);
        let text = cut(self.filled(question).trim(), BODY_MAX);
        let tracker = &self.means.tracker;
        self.write(|| tracker.comment(&self.name, key, &text, &[]))?;
        let number = self.desk.open();
        // The step is found by what it was begun as.
        let step = asked(question);
        self.record
            .waiting(Some(RunQuestion { number, text }), &step);
        let said = loop {
            if let Some(yes) = self.desk.said() {
                break Ok(yes);
            }
            if self.stop.load(Ordering::SeqCst) {
                break Err(Halt::Stopped);
            }
            thread::sleep(POLL);
        };
        self.desk.close();
        self.record.waiting(None, &step);
        said
    }
}
