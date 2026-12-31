//! One time an automation ran: what it did, step by step.

use serde::{Deserialize, Serialize};

use crate::IssueKey;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct AutomationRun {
    pub id: String,
    /// The automation's id and name.
    pub automation: String,
    pub name: String,
    pub issue: Option<IssueKey>,
    /// Milliseconds since 1970.
    pub started_at: u64,
    pub ended_at: Option<u64>,
    pub state: RunState,
    /// Why it failed; empty otherwise.
    pub error: String,
    /// In the order they started.
    pub steps: Vec<RunStep>,
    /// What it waits for the owner to answer.
    #[serde(default)]
    pub question: Option<RunQuestion>,
}

/// A yes or no asked by a run. An answer names the number, so it reaches this question only.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct RunQuestion {
    pub number: u32,
    pub text: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RunState {
    Running,
    /// Asked the owner and waits for yes or no.
    Waiting,
    Done,
    Failed,
    Stopped,
}

impl RunState {
    /// Whether it is over.
    #[must_use]
    pub const fn ended(self) -> bool {
        matches!(self, Self::Done | Self::Failed | Self::Stopped)
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct RunStep {
    /// What the step does, in words.
    pub label: String,
    pub state: RunState,
    /// What an agent answered or a command wrote.
    pub output: String,
}
