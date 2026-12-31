//! The record of a run, saved at each thing it does.

use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::{SystemTime, UNIX_EPOCH};

use morgan_issues_model::{AutomationRun, RunQuestion, RunState, RunStep};

use crate::halt::Halt;
use crate::history;

pub(crate) struct Record {
    dir: PathBuf,
    run: Mutex<AutomationRun>,
}

impl Record {
    pub(crate) const fn new(dir: PathBuf, run: AutomationRun) -> Self {
        Self {
            dir,
            run: Mutex::new(run),
        }
    }

    /// Notes a step that starts and gives its place.
    pub(crate) fn begin(&self, label: String) -> usize {
        let mut run = self.locked();
        run.steps.push(RunStep {
            label,
            state: RunState::Running,
            output: String::new(),
        });
        self.keep(&run);
        run.steps.len() - 1
    }

    pub(crate) fn end(&self, place: usize, done: &Result<String, Halt>) {
        let mut run = self.locked();
        if let Some(step) = run.steps.get_mut(place) {
            (step.state, step.output) = match done {
                Ok(output) => (RunState::Done, output.clone()),
                Err(Halt::Stopped) => (RunState::Stopped, String::new()),
                Err(Halt::Failed(why)) => (RunState::Failed, why.clone()),
            };
        }
        self.keep(&run);
    }

    /// What the run waits for the owner to answer, if anything.
    /// `asking` is the label of the step that asks.
    pub(crate) fn waiting(&self, question: Option<RunQuestion>, asking: &str) {
        let mut run = self.locked();
        let (from, to) = if question.is_some() {
            (RunState::Running, RunState::Waiting)
        } else {
            (RunState::Waiting, RunState::Running)
        };
        let mut steps = run.steps.iter_mut();
        if let Some(step) = steps.find(|step| step.state == from && step.label == asking) {
            step.state = to;
        }
        run.state = if question.is_some() {
            RunState::Waiting
        } else {
            RunState::Running
        };
        run.question = question;
        self.keep(&run);
    }

    pub(crate) fn finish(&self, done: Result<(), Halt>) {
        let mut run = self.locked();
        match done {
            Ok(()) => run.state = RunState::Done,
            Err(Halt::Stopped) => run.state = RunState::Stopped,
            Err(Halt::Failed(why)) => {
                run.state = RunState::Failed;
                run.error = why;
            }
        }
        run.ended_at = Some(now());
        self.keep(&run);
    }

    fn locked(&self) -> MutexGuard<'_, AutomationRun> {
        self.run.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn keep(&self, run: &AutomationRun) {
        // A full disk must not end the run halfway; the next step tries again.
        drop(history::save(&self.dir, run));
    }
}

/// Milliseconds since 1970.
pub(crate) fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |since| {
            u64::try_from(since.as_millis()).unwrap_or(u64::MAX)
        })
}
