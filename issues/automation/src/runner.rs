//! Starting, stopping and listing runs. Each goes on in a thread of its own.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

use morgan_issues_model::{
    Auth, Automation, AutomationRun, ErrorCode, Failure, IssueKey, RunState, Trigger, needs_issue,
};

use crate::check::problems;
use crate::desk::Desk;
use crate::engine::Session;
use crate::parse::parse;
use crate::record::{Record, now};
use crate::{folder, history, programs::Programs, tracker::Tracker};

/// How often the owner's reply is looked for.
pub(crate) const POLL: Duration = Duration::from_millis(500);

/// What every run has to work with.
pub(crate) struct Means {
    pub dir: PathBuf,
    pub tracker: Box<dyn Tracker>,
    pub programs: Programs,
}

struct Active {
    run: String,
    automation: String,
    issue: Option<IssueKey>,
    stop: Arc<AtomicBool>,
    desk: Arc<Desk>,
}

pub struct Runner {
    pub(crate) means: Arc<Means>,
    active: Arc<Mutex<Vec<Active>>>,
    count: AtomicU64,
    /// Whether an enabled automation waits for a time of the day.
    pub(crate) scheduled: AtomicBool,
}

impl Runner {
    /// `dir` is the data folder. What a daemon before this one left running is marked as failed.
    #[must_use]
    pub fn new(dir: PathBuf, tracker: Box<dyn Tracker>, programs: Programs) -> Self {
        // A history that cannot be read is reported when it is asked for.
        drop(history::interrupt(&dir, now()));
        let means = Means {
            dir,
            tracker,
            programs,
        };
        let runner = Self {
            means: Arc::new(means),
            active: Arc::default(),
            count: AtomicU64::new(0),
            scheduled: AtomicBool::new(false),
        };
        runner.tick();
        runner
    }

    /// Whether anything runs, or waits for its time.
    #[must_use]
    pub fn busy(&self) -> bool {
        self.scheduled.load(Ordering::SeqCst) || !self.locked().is_empty()
    }

    pub(crate) fn running(&self, automation: &str) -> bool {
        self.locked().iter().any(|one| one.automation == automation)
    }

    pub(crate) fn running_on(&self, issue: IssueKey) -> bool {
        self.locked().iter().any(|one| one.issue == Some(issue))
    }

    pub(crate) fn start(
        &self,
        auth: &Auth,
        id: &str,
        issue: Option<IssueKey>,
    ) -> Result<AutomationRun, Failure> {
        owner(auth, "runs an automation")?;
        self.launch(id, issue)
    }

    /// Starts it, whoever or whatever asked.
    pub(crate) fn launch(
        &self,
        id: &str,
        issue: Option<IssueKey>,
    ) -> Result<AutomationRun, Failure> {
        let automation = self.ready(id, issue)?;
        let mut active = self.locked();
        if active
            .iter()
            .any(|one| one.automation == id && one.issue == issue)
        {
            return Err(refused(ErrorCode::Held, "it is already running".to_owned()));
        }
        let started_at = now();
        let number = self.count.fetch_add(1, Ordering::SeqCst);
        let run = AutomationRun {
            id: format!("{started_at}-{number}"),
            automation: id.to_owned(),
            name: automation.name.clone(),
            issue,
            started_at,
            ended_at: None,
            state: RunState::Running,
            error: String::new(),
            steps: Vec::new(),
            question: None,
        };
        history::save(&self.means.dir, &run)
            .map_err(|error| refused(ErrorCode::Internal, error.to_string()))?;
        // Old runs left behind cost disk, never the new one.
        drop(history::prune(&self.means.dir));
        let stop = Arc::new(AtomicBool::new(false));
        let desk = Arc::new(Desk::default());
        active.push(Active {
            run: run.id.clone(),
            automation: id.to_owned(),
            issue,
            stop: Arc::clone(&stop),
            desk: Arc::clone(&desk),
        });
        drop(active);
        self.go(automation, run.clone(), stop, desk);
        Ok(run)
    }

    fn go(
        &self,
        automation: Automation,
        run: AutomationRun,
        stop: Arc<AtomicBool>,
        desk: Arc<Desk>,
    ) {
        let (means, active) = (Arc::clone(&self.means), Arc::clone(&self.active));
        thread::spawn(move || {
            let id = run.id.clone();
            let issue = run.issue;
            let record = Record::new(means.dir.clone(), run);
            let session = Session {
                means: &means,
                name: automation.name,
                files: history::folder(&means.dir).join(&id),
                issue,
                stop: &stop,
                record: &record,
                desk: &desk,
                asking: Mutex::default(),
                answers: Mutex::default(),
                folder: Mutex::default(),
            };
            record.finish(session.steps(&automation.steps));
            let mut active = active.lock().unwrap_or_else(PoisonError::into_inner);
            active.retain(|one| one.run != id);
        });
    }

    /// The automation, when it can run on what it is given.
    fn ready(&self, id: &str, issue: Option<IssueKey>) -> Result<Automation, Failure> {
        let yaml = folder::read(&self.means.dir, id)
            .map_err(|_| refused(ErrorCode::NotFound, format!("no automation `{id}`")))?;
        let invalid = |message| refused(ErrorCode::Invalid, message);
        let automation = parse(&yaml).map_err(invalid)?;
        if let Some(problem) = problems(&automation, &self.means.tracker.boards()).first() {
            return Err(invalid(format!("it is not ready to run: {problem}")));
        }
        let Some(key) = issue else {
            if needs_issue(&automation.steps) {
                return Err(invalid("it acts on an issue: say which".to_owned()));
            }
            return Ok(automation);
        };
        let found = self
            .means
            .tracker
            .issue(key)
            .map_err(|message| refused(ErrorCode::NotFound, message))?;
        if let Trigger::Column { board, .. } = &automation.when
            && *board != found.board
        {
            return Err(invalid(format!("it is for issues of board `{board}`")));
        }
        Ok(automation)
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

    fn locked(&self) -> MutexGuard<'_, Vec<Active>> {
        self.active.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

pub(crate) fn owner(auth: &Auth, what: &str) -> Result<(), Failure> {
    if *auth == Auth::Owner {
        return Ok(());
    }
    Err(refused(ErrorCode::Denied, format!("only the owner {what}")))
}

pub(crate) fn refused(code: ErrorCode, message: String) -> Failure {
    Failure { code, message }
}
