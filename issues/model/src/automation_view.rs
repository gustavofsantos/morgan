//! What is asked about automations, and what comes back.

use serde::{Deserialize, Serialize};

use crate::{Automation, Trigger};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AutomationOp {
    List,
    /// One, by the name of its file.
    Show(String),
    /// Says what is wrong with a file not necessarily kept among the others.
    Check(String),
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct AutomationSummary {
    pub id: String,
    /// The id again when the file cannot be read.
    pub name: String,
    pub enabled: bool,
    pub when: Option<Trigger>,
    /// How many things keep it from running.
    pub problems: usize,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct AutomationReport {
    /// Empty for a text that was only checked.
    pub id: String,
    pub yaml: String,
    /// None when the text is not an automation at all.
    pub automation: Option<Automation>,
    /// What keeps it from running; none when it is ready.
    pub problems: Vec<String>,
}
