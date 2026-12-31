//! The steps that call a program or wait for the owner.

use std::path::PathBuf;
use std::sync::PoisonError;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::thread;

use morgan_issues_model::{Actor, AgentStep};

use crate::engine::Session;
use crate::halt::Halt;
use crate::process::Running;
use crate::programs::Programs;
use crate::prompt::prompt;
use crate::runner::POLL;

/// So that no two programs of a daemon share files.
static PROGRAMS: AtomicUsize = AtomicUsize::new(0);

const YES: &str = "Yes";
const NO: &str = "No";

impl Session<'_> {
    pub(crate) fn agent(&self, step: &AgentStep) -> Result<String, Halt> {
        let folder = self.folder()?;
        let issue = match self.issue {
            Some(key) => Some(self.means.tracker.issue(key)?),
            None => None,
        };
        let task = prompt(&self.filled(&step.prompt), issue.as_ref());
        let (mut command, input) = self.means.programs.agent(step, task);
        command.current_dir(folder);
        let answer = self.running().run(command, &input)?;
        let mut answers = self.answers.lock().unwrap_or_else(PoisonError::into_inner);
        answers.insert(step.name.clone(), answer.clone());
        Ok(answer)
    }

    /// The command is run as written: an answer quoted in it could be any command.
    pub(crate) fn shell(&self, line: &str) -> Result<String, Halt> {
        let folder = self.folder()?;
        let mut command = Programs::shell(line);
        let issue = self.issue.map(|key| key.to_string());
        command
            .env("MI_WORKSPACE_DIR", &folder)
            .env("MI_ISSUE", issue.unwrap_or_default())
            .current_dir(folder);
        self.running().run(command, "")
    }

    /// Asks on the issue and waits for the owner to say yes or no.
    pub(crate) fn ask(&self, question: &str) -> Result<bool, Halt> {
        let key = self.on_issue()?;
        let tracker = &self.means.tracker;
        let asked = tracker.issue(key)?.comments.len();
        let question = self.filled(question);
        self.write(|| tracker.comment(&self.name, key, &question, &[YES, NO]))?;
        self.record.waiting(true);
        let said = loop {
            if self.stop.load(Ordering::SeqCst) {
                break Err(Halt::Stopped);
            }
            let comments = tracker.issue(key)?.comments;
            let replies = comments.iter().skip(asked);
            let mut owners = replies.filter(|comment| comment.author == Actor::Owner);
            if let Some(yes) = owners.find_map(|comment| yes_or_no(&comment.text)) {
                break Ok(yes);
            }
            thread::sleep(POLL);
        };
        self.record.waiting(false);
        said
    }

    /// The issue's workspace, or a folder of the run's own.
    fn folder(&self) -> Result<PathBuf, Halt> {
        // Held while one is made, so steps started together make only one.
        let mut folder = self.folder.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(folder) = folder.as_ref() {
            return Ok(folder.clone());
        }
        let workspace = match self.issue {
            Some(key) => self.means.tracker.folder(&self.name, key)?,
            None => None,
        };
        let found = if let Some(workspace) = workspace {
            workspace
        } else {
            let empty = self.files.join("work");
            std::fs::create_dir_all(&empty)
                .map_err(|error| format!("{}: {error}", empty.display()))?;
            empty
        };
        Ok(folder.insert(found).clone())
    }

    fn running(&self) -> Running<'_> {
        let number = PROGRAMS.fetch_add(1, Ordering::SeqCst);
        Running {
            files: &self.files,
            name: number.to_string(),
            limit: self.means.programs.limit,
            stop: self.stop,
        }
    }
}

fn yes_or_no(text: &str) -> Option<bool> {
    let said = text.trim().trim_end_matches('.');
    if said.eq_ignore_ascii_case(YES) {
        Some(true)
    } else if said.eq_ignore_ascii_case(NO) {
        Some(false)
    } else {
        None
    }
}
