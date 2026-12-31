//! An automation: when it starts and the steps it takes. It is written as a YAML file.

use serde::{Deserialize, Serialize};

use crate::Priority;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Automation {
    pub name: String,
    /// Off until the owner turns it on: only then does it start by itself.
    #[serde(default)]
    pub enabled: bool,
    pub when: Trigger,
    pub steps: Vec<Step>,
}

/// What starts it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
pub enum Trigger {
    /// Only when asked to run, on an issue.
    Manual,
    /// An issue enters a column; board and column are their ids.
    Column { board: String, column: String },
    /// At a time of the computer's clock, `HH:MM`; on every day when none is named.
    Schedule {
        #[serde(default)]
        days: Vec<Weekday>,
        at: String,
    },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Weekday {
    Mon,
    Tue,
    Wed,
    Thu,
    Fri,
    Sat,
    Sun,
}

/// One thing it does. A text may quote what an agent step answered, as `{Its name}`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Step {
    Agent(AgentStep),
    /// The steps start together.
    Parallel(Vec<Self>),
    If(Condition),
    /// Waits for the owner's yes or no.
    Ask(Question),
    /// Moves the issue to a column, by id.
    Move(String),
    /// Comments on the issue.
    Comment(String),
    /// Creates an issue.
    File(NewIssueStep),
    /// Runs a command on this computer.
    Run(String),
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AgentStep {
    /// What the answer is quoted by.
    pub name: String,
    #[serde(default)]
    pub by: AgentKind,
    #[serde(default)]
    pub access: Access,
    pub prompt: String,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AgentKind {
    #[default]
    Claude,
    Cursor,
}

/// What an agent step may do.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Access {
    #[default]
    ReadCode,
    EditCode,
    /// Anything the owner can do on this computer.
    RunCommands,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Condition {
    /// The agent step whose answer is looked at.
    pub step: String,
    pub says: String,
    #[serde(default)]
    pub then: Vec<Step>,
    #[serde(default)]
    pub otherwise: Vec<Step>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Question {
    pub question: String,
    #[serde(default)]
    pub yes: Vec<Step>,
    #[serde(default)]
    pub no: Vec<Step>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NewIssueStep {
    pub board: String,
    pub title: String,
    #[serde(default)]
    pub priority: Priority,
}

/// Whether a step acts on the issue a run is for, so that the run needs one.
#[must_use]
pub fn needs_issue(steps: &[Step]) -> bool {
    steps.iter().any(|step| match step {
        Step::Move(_) | Step::Comment(_) | Step::Ask(_) => true,
        Step::Parallel(steps) => needs_issue(steps),
        Step::If(condition) => needs_issue(&condition.then) || needs_issue(&condition.otherwise),
        Step::Agent(_) | Step::File(_) | Step::Run(_) => false,
    })
}
