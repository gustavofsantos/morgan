//! Carrying out the steps of one run, in order.

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, PoisonError};
use std::thread;
use std::time::Instant;

use morgan_issues_model::{BODY_MAX, IssueKey, Step, TITLE_MAX, Trigger};

use crate::cut::cut;
use crate::describe::label;
use crate::desk::Desk;
use crate::halt::Halt;
use crate::names::Names;
use crate::record::Record;
use crate::runner::{Means, POLL};
use crate::tracker::Refusal;

/// One run as it goes.
pub(crate) struct Session<'a> {
    pub means: &'a Means,
    /// The automation's name, which signs what it writes.
    pub name: String,
    /// The run's own folder, for what its programs read and write.
    pub files: PathBuf,
    pub issue: Option<IssueKey>,
    /// What started it, which says where the issue can be.
    pub trigger: Trigger,
    pub stop: &'a AtomicBool,
    pub record: &'a Record,
    /// Where the owner's answers arrive, and the turn to ask.
    pub desk: &'a Desk,
    pub asking: Mutex<()>,
    /// What each agent step answered.
    pub answers: Mutex<BTreeMap<String, String>>,
    /// Where programs run, once one needs it.
    pub folder: Mutex<Option<PathBuf>>,
}

impl Session<'_> {
    pub(crate) fn steps(&self, steps: &[Step]) -> Result<(), Halt> {
        for step in steps {
            self.step(step)?;
        }
        Ok(())
    }

    fn step(&self, step: &Step) -> Result<(), Halt> {
        if self.stop.load(Ordering::SeqCst) {
            return Err(Halt::Stopped);
        }
        let on = self
            .issue
            .map_or_else(|| "the issue".to_owned(), |key| key.to_string());
        let boards = self.means.tracker.boards();
        let names = Names {
            boards: &boards,
            trigger: &self.trigger,
        };
        let place = self.record.begin(label(step, &on, &names));
        let done = self.act(step);
        self.record.end(place, &done);
        done.map(drop)
    }

    /// Does the step and gives what to record of it.
    fn act(&self, step: &Step) -> Result<String, Halt> {
        let none = String::new;
        match step {
            Step::Agent(agent) => self.agent(agent),
            Step::Parallel(steps) => self.together(steps).map(|()| none()),
            Step::If(condition) => {
                let answer = self.answer(&condition.step).to_lowercase();
                let yes = answer.contains(&condition.says.to_lowercase());
                let branch = if yes {
                    &condition.then
                } else {
                    &condition.otherwise
                };
                self.steps(branch)
                    .map(|()| if yes { "It does" } else { "It does not" }.to_owned())
            }
            Step::Ask(ask) => {
                let yes = self.ask(&ask.question)?;
                self.steps(if yes { &ask.yes } else { &ask.no })
                    .map(|()| if yes { "Yes" } else { "No" }.to_owned())
            }
            Step::Move(column) => {
                let key = self.on_issue()?;
                let tracker = &self.means.tracker;
                self.write(|| tracker.move_to(&self.name, key, column))?;
                Ok(none())
            }
            Step::Comment(text) => {
                let key = self.on_issue()?;
                let body = cut(&self.filled(text), BODY_MAX);
                let tracker = &self.means.tracker;
                self.write(|| tracker.comment(&self.name, key, &body, &[]))?;
                Ok(body)
            }
            Step::File(file) => {
                let title = cut(&self.filled(&file.title).replace('\n', " "), TITLE_MAX);
                let tracker = &self.means.tracker;
                self.write(|| tracker.file(&self.name, &file.board, &title, file.priority))?;
                Ok(title)
            }
            Step::Run(command) => self.shell(command),
        }
    }

    /// All start at once and all are waited for; the first failure is the run's.
    fn together(&self, steps: &[Step]) -> Result<(), Halt> {
        thread::scope(|scope| {
            #[expect(
                clippy::needless_collect,
                reason = "all start before any is waited for"
            )]
            let started: Vec<_> = steps
                .iter()
                .map(|step| scope.spawn(move || self.step(step)))
                .collect();
            let ended: Vec<_> = started
                .into_iter()
                .map(|one| {
                    one.join()
                        .unwrap_or_else(|_| Err(Halt::Failed("a step broke".to_owned())))
                })
                .collect();
            ended.into_iter().collect()
        })
    }

    /// Writes, waiting while an agent holds the issue: the one whose move started the run may still.
    pub(crate) fn write(&self, write: impl Fn() -> Result<(), Refusal>) -> Result<(), Halt> {
        let began = Instant::now();
        loop {
            match write() {
                Ok(()) => return Ok(()),
                Err(Refusal::Held(why)) if began.elapsed() >= self.means.programs.limit => {
                    return Err(Halt::Failed(why));
                }
                Err(Refusal::Held(_)) => {}
                Err(Refusal::Refused(why)) => return Err(Halt::Failed(why)),
            }
            if self.stop.load(Ordering::SeqCst) {
                return Err(Halt::Stopped);
            }
            thread::sleep(POLL);
        }
    }

    pub(crate) fn on_issue(&self) -> Result<IssueKey, Halt> {
        self.issue
            .ok_or_else(|| Halt::Failed("this run is on no issue".to_owned()))
    }

    fn answer(&self, step: &str) -> String {
        let answers = self.answers.lock().unwrap_or_else(PoisonError::into_inner);
        answers.get(step).cloned().unwrap_or_default()
    }

    pub(crate) fn filled(&self, text: &str) -> String {
        let answers = self.answers.lock().unwrap_or_else(PoisonError::into_inner);
        crate::prompt::fill(text, &answers)
    }
}
