//! A runner over the fake tracker and agent, and what tests do with it.

use std::fs;
use std::path::PathBuf;
use std::thread;
use std::time::{Duration, Instant};

use morgan_issues_automation::{Programs, Runner};
use morgan_issues_model::{Auth, AutomationOp, AutomationRun, IssueKey, Reply, RunState};
use tempfile::TempDir;

use crate::tracker::Fake;

pub(crate) struct Fixture {
    pub dir: TempDir,
    pub tracker: Fake,
    pub runner: Runner,
}

impl Fixture {
    pub(crate) fn new() -> Self {
        Self::within(Duration::from_secs(60))
    }

    pub(crate) fn within(limit: Duration) -> Self {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("automations")).unwrap();
        let agent = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/agent.sh");
        let mut programs = Programs::new(agent.clone(), agent);
        programs.limit = limit;
        let tracker = Fake::default();
        let runner = Runner::new(dir.path().into(), Box::new(tracker.clone()), programs);
        Self {
            dir,
            tracker,
            runner,
        }
    }

    /// The runner over the tracker as it is now.
    pub(crate) fn rebuild(&mut self) {
        let agent = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/agent.sh");
        let programs = Programs::new(agent.clone(), agent);
        let tracker = Box::new(self.tracker.clone());
        self.runner = Runner::new(self.dir.path().into(), tracker, programs);
    }

    pub(crate) fn keep(&self, id: &str, yaml: &str) {
        let file = self.dir.path().join(format!("automations/{id}.yaml"));
        fs::write(file, yaml).unwrap();
    }

    pub(crate) fn run(&self, auth: Auth, id: &str, issue: Option<IssueKey>) -> Reply {
        self.runner.answer(&AutomationOp::Run {
            auth,
            id: id.to_owned(),
            issue,
        })
    }

    /// Starts it as the owner.
    pub(crate) fn start(&self, id: &str, issue: Option<IssueKey>) -> String {
        let reply = self.run(Auth::Owner, id, issue);
        let Reply::Run(run) = reply else {
            panic!("{reply:?}")
        };
        run.id
    }

    pub(crate) fn runs(&self) -> Vec<AutomationRun> {
        let reply = self.runner.answer(&AutomationOp::Runs(None));
        let Reply::Runs(runs) = reply else {
            panic!("{reply:?}")
        };
        runs
    }

    /// Waits for the run's first step to start.
    pub(crate) fn stepping(&self, id: &str) {
        let began = Instant::now();
        while !self
            .runs()
            .iter()
            .any(|run| run.id == id && !run.steps.is_empty())
        {
            assert!(began.elapsed() < Duration::from_secs(20));
            thread::sleep(Duration::from_millis(10));
        }
    }

    /// Waits for the run to end, though the runner stays busy with a schedule.
    pub(crate) fn until_done(&self, id: &str) {
        let began = Instant::now();
        while !self
            .runs()
            .iter()
            .any(|run| run.id == id && run.state.ended())
        {
            assert!(began.elapsed() < Duration::from_secs(20));
            thread::sleep(Duration::from_millis(10));
        }
    }

    /// The run once it is in `state`.
    pub(crate) fn until(&self, id: &str, state: RunState) -> AutomationRun {
        let began = Instant::now();
        loop {
            let found = self.runs().into_iter().find(|run| run.id == id).unwrap();
            if found.state == state && (!state.ended() || !self.runner.busy()) {
                return found;
            }
            // The runner can still be busy for a moment after the run says it ended.
            let other = found.state.ended() && found.state != state;
            assert!(
                !other && began.elapsed() < Duration::from_secs(20),
                "{found:?}"
            );
            thread::sleep(Duration::from_millis(10));
        }
    }
}
