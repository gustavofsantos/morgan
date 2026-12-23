//! How values are written for a person.

use std::time::{SystemTime, UNIX_EPOCH};

use morgan_issues_model::{Actor, Priority};

/// How long ago a time in milliseconds was.
pub(crate) fn ago(at: u64) -> String {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_secs());
    let seconds = now.saturating_sub(at / 1000);
    match seconds {
        0..60 => "now".to_owned(),
        60..3600 => format!("{} min ago", seconds / 60),
        3600..86_400 => format!("{} h ago", seconds / 3600),
        _ => format!("{} d ago", seconds / 86_400),
    }
}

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
