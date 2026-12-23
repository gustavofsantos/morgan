//! How values are written for a person.

use morgan_issues_model::{Actor, Priority};

/// A number of issues, in words.
pub(crate) fn issue_count(count: usize) -> String {
    if count == 1 {
        "1 issue".to_owned()
    } else {
        format!("{count} issues")
    }
}

/// The person reading is the owner.
pub(crate) fn author(actor: &Actor) -> String {
    match actor {
        Actor::Owner => "You".to_owned(),
        Actor::Agent(name) => name.clone(),
    }
}

pub(crate) const PRIORITIES: [Priority; 5] = [
    Priority::None,
    Priority::Urgent,
    Priority::High,
    Priority::Medium,
    Priority::Low,
];

pub(crate) fn priority_name(priority: Priority) -> &'static str {
    match priority {
        Priority::Urgent => "Urgent",
        Priority::High => "High",
        Priority::Medium => "Medium",
        Priority::Low => "Low",
        Priority::None => "No priority",
    }
}
