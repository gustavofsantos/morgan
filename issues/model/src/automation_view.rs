//! What is asked about automations, and what comes back.

use serde::{Deserialize, Serialize};

use crate::{Auth, Automation, IssueKey, Trigger};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AutomationOp {
    List,
    /// One, by the name of its file.
    Show(String),
    /// Says what is wrong with a file not necessarily kept among the others.
    Check(String),
    /// What running it would do, in words. Nothing is changed and no agent is called.
    Plan {
        id: String,
        issue: Option<IssueKey>,
    },
    /// Runs it now, whether or not it is enabled. Only the owner may.
    Run {
        auth: Auth,
        id: String,
        issue: Option<IssueKey>,
    },
    /// Lets it start by itself, or not. Only the owner may.
    Enable {
        auth: Auth,
        id: String,
        on: bool,
    },
    /// Stops a run. Only the owner may.
    Stop {
        auth: Auth,
        run: String,
    },
    /// Says yes or no to the question a run is waiting on, named by its number. Only the owner may.
    Answer {
        auth: Auth,
        run: String,
        question: u32,
        yes: bool,
    },
    /// Writes what was built in the window. Without an id a new file is made, named after it.
    /// Only the owner may.
    Save {
        auth: Auth,
        id: Option<String>,
        automation: Box<Automation>,
    },
    /// Deletes its file. Refused while a run of it goes on. Only the owner may.
    Remove {
        auth: Auth,
        id: String,
    },
    /// The runs waiting for the owner's answer: cheap enough to ask all the time.
    Waiting,
    /// The runs, newest first: of one automation, or of all.
    Runs(Option<String>),
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct AutomationSummary {
    pub id: String,
    /// The id again when the file cannot be read.
    pub name: String,
    pub enabled: bool,
    /// It was turned on and its file changed since: the owner has to turn it on again.
    pub changed: bool,
    pub when: Option<Trigger>,
    /// How many things keep it from running.
    pub problems: usize,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct AutomationReport {
    /// Empty for a text that was only checked.
    pub id: String,
    pub yaml: String,
    /// It was turned on and its file changed since: the owner has to turn it on again.
    pub changed: bool,
    /// Whether the text has comments, which saving from the window loses.
    pub comments: bool,
    /// None when the text is not an automation at all.
    pub automation: Option<Automation>,
    /// What keeps it from running; none when it is ready.
    pub problems: Vec<String>,
}
