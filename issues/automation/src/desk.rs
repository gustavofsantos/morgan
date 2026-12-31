//! Where a run's yes or no arrives. Each question has a number, so an answer given to another one,
//! or before this one was asked, is not taken.

use std::sync::{Mutex, MutexGuard, PoisonError};

#[derive(Default)]
pub(crate) struct Desk(Mutex<Question>);

#[derive(Default)]
struct Question {
    number: u32,
    open: bool,
    said: Option<bool>,
}

impl Desk {
    /// Starts waiting and gives the question's number.
    pub(crate) fn open(&self) -> u32 {
        let mut question = self.locked();
        question.number += 1;
        question.open = true;
        question.said = None;
        question.number
    }

    /// Whether `number` is the question waiting, which now has its answer.
    pub(crate) fn answer(&self, number: u32, yes: bool) -> bool {
        let mut question = self.locked();
        let waiting = question.open && question.number == number && question.said.is_none();
        if waiting {
            question.said = Some(yes);
        }
        waiting
    }

    pub(crate) fn said(&self) -> Option<bool> {
        self.locked().said
    }

    /// Whether a question is open and nothing was said to it yet.
    pub(crate) fn waiting(&self) -> bool {
        let question = self.locked();
        question.open && question.said.is_none()
    }

    pub(crate) fn close(&self) {
        self.locked().open = false;
    }

    fn locked(&self) -> MutexGuard<'_, Question> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }
}
