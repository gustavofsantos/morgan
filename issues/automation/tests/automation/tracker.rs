//! A tracker in memory, with one issue, that notes what was written.

use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use morgan_issues_automation::{Refusal, Tracker};
use morgan_issues_model::{Actor, BoardView, HistoryEntry, IssueKey, IssueView, Priority};

use crate::support::{board, boards};

pub(crate) const ISSUE: IssueKey = IssueKey(1);

#[derive(Default)]
pub(crate) struct Written {
    pub done: Vec<String>,
    /// How many writes are refused because an agent holds the issue.
    pub held: usize,
    pub comments: Vec<HistoryEntry>,
}

#[derive(Clone, Default)]
pub(crate) struct Fake {
    pub written: Arc<Mutex<Written>>,
    /// Where its workspace is, when it has one.
    pub workspace: Option<PathBuf>,
}

impl Fake {
    pub(crate) fn done(&self) -> Vec<String> {
        self.written.lock().unwrap().done.clone()
    }

    pub(crate) fn say(&self, author: Actor, text: &str) {
        let entry = HistoryEntry {
            comment: None,
            author,
            at: 0,
            text: text.to_owned(),
            answers: Vec::new(),
        };
        self.written.lock().unwrap().comments.push(entry);
    }

    /// Waits until `writes` things were written.
    pub(crate) fn asked(&self, writes: usize) {
        let began = Instant::now();
        while self.done().len() < writes {
            assert!(
                began.elapsed() < Duration::from_secs(20),
                "{:?}",
                self.done()
            );
            thread::sleep(Duration::from_millis(10));
        }
    }

    fn note(&self, what: String) {
        self.written.lock().unwrap().done.push(what);
    }
}

impl Tracker for Fake {
    fn boards(&self) -> Vec<BoardView> {
        let mut all = boards();
        all.push(board("tasks", &["todo", "done"]));
        all
    }

    fn issue(&self, key: IssueKey) -> Result<IssueView, String> {
        if key != ISSUE {
            return Err(format!("no issue {key}"));
        }
        Ok(IssueView {
            archived: false,
            key,
            title: "Fix the door".to_owned(),
            board: "tasks".to_owned(),
            column: "todo".to_owned(),
            priority: Priority::None,
            project: None,
            held_by: None,
            description: "It squeaks.".to_owned(),
            relations: Vec::new(),
            comments: self.written.lock().unwrap().comments.clone(),
            history: Vec::new(),
        })
    }

    fn comment(&self, by: &str, _: IssueKey, body: &str, answers: &[&str]) -> Result<(), Refusal> {
        {
            let mut written = self.written.lock().unwrap();
            if written.held > 0 {
                written.held -= 1;
                return Err(Refusal::Held("held".to_owned()));
            }
        }
        let entry = HistoryEntry {
            comment: None,
            author: Actor::Agent(by.to_owned()),
            at: 0,
            text: body.to_owned(),
            answers: answers.iter().map(|&answer| answer.to_owned()).collect(),
        };
        self.written.lock().unwrap().comments.push(entry);
        self.note(format!("comment {answers:?}: {body}"));
        Ok(())
    }

    fn move_to(&self, _: &str, _: IssueKey, column: &str) -> Result<(), Refusal> {
        self.note(format!("move {column}"));
        Ok(())
    }

    fn file(&self, _: &str, board: &str, title: &str, _: Priority) -> Result<(), Refusal> {
        self.note(format!("file {board}: {title}"));
        Ok(())
    }

    fn folder(&self, _: IssueKey, _: &dyn Fn() -> bool) -> Result<Option<PathBuf>, String> {
        Ok(self.workspace.clone())
    }
}
