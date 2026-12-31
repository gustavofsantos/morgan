//! Asking the owner on the issue and waiting for yes or no. A reply is a comment like any other,
//! so it is taken for the latest question: runs ask one at a time on an issue, and a yes to a
//! question someone else asked since is not this one's.

use std::sync::atomic::Ordering;
use std::sync::{Mutex, PoisonError};
use std::thread;

use morgan_issues_model::{Actor, HistoryEntry, IssueKey};

use crate::engine::Session;
use crate::halt::Halt;
use crate::runner::POLL;

const YES: &str = "Yes";
const NO: &str = "No";

/// The issues a run is waiting for an answer on.
#[derive(Default)]
pub(crate) struct Asking(Mutex<Vec<IssueKey>>);

impl Asking {
    fn take(&self, issue: IssueKey) -> bool {
        let mut taken = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        let free = !taken.contains(&issue);
        if free {
            taken.push(issue);
        }
        free
    }

    fn give_back(&self, issue: IssueKey) {
        let mut taken = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        taken.retain(|one| *one != issue);
    }
}

impl Session<'_> {
    pub(crate) fn ask(&self, question: &str) -> Result<bool, Halt> {
        let key = self.on_issue()?;
        self.record.waiting(true);
        let said = self.take_turn(key).and_then(|()| {
            let said = self.asked(key, question);
            self.means.asking.give_back(key);
            said
        });
        self.record.waiting(false);
        said
    }

    fn take_turn(&self, key: IssueKey) -> Result<(), Halt> {
        while !self.means.asking.take(key) {
            self.pause()?;
        }
        Ok(())
    }

    fn pause(&self) -> Result<(), Halt> {
        if self.stop.load(Ordering::SeqCst) {
            return Err(Halt::Stopped);
        }
        thread::sleep(POLL);
        Ok(())
    }

    fn asked(&self, key: IssueKey, question: &str) -> Result<bool, Halt> {
        let tracker = &self.means.tracker;
        let before = tracker.issue(key)?.comments.len();
        let question = self.filled(question);
        self.write(|| tracker.comment(&self.name, key, &question, &[YES, NO]))?;
        loop {
            let comments = tracker.issue(key)?.comments;
            if let Some(yes) = answer(comments.get(before..).unwrap_or_default()) {
                return Ok(yes);
            }
            self.pause()?;
        }
    }
}

/// The owner's yes or no to the question that starts `since`.
fn answer(since: &[HistoryEntry]) -> Option<bool> {
    // The questions others asked after it that the owner has yet to answer.
    let mut others = 0_usize;
    for comment in since.iter().skip(1) {
        if comment.author != Actor::Owner {
            others += usize::from(!comment.answers.is_empty());
        } else if others > 0 {
            others -= 1;
        } else if let Some(yes) = yes_or_no(&comment.text) {
            return Some(yes);
        }
    }
    None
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
