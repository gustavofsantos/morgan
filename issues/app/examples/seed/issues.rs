//! What the seeded board holds. MOR-1 is the one the issue screenshot opens.

use super::Priority;

pub(crate) struct Seed {
    pub(crate) title: &'static str,
    pub(crate) column: &'static str,
    pub(crate) priority: Priority,
    pub(crate) project: &'static str,
    pub(crate) description: &'static str,
}

pub(crate) const REPORT: &str =
    "Reproduced. The new address format uses only the id, and the rename test passes.";

pub(crate) const QUESTION: &str = "Before I open the PR: should addresses that include the old \
     title keep working, or can they break?";

const fn issue(
    title: &'static str,
    column: &'static str,
    priority: Priority,
    project: &'static str,
) -> Seed {
    Seed {
        title,
        column,
        priority,
        project,
        description: "",
    }
}

pub(crate) const ISSUES: &[Seed] = &[
    Seed {
        description: "I copied a board address into an agent, renamed the board, and the agent \
                      could not find it anymore.\n\nAn address should survive a rename.",
        ..issue(
            "Addresses break when a board is renamed",
            "needs-me",
            Priority::High,
            "morgan",
        )
    },
    issue(
        "Agents search before creating an issue",
        "todo",
        Priority::Urgent,
        "morgan",
    ),
    issue(
        "Arrows detach when an item is resized",
        "doing",
        Priority::Medium,
        "morgan",
    ),
    issue(
        "Every screen in English",
        "review",
        Priority::Medium,
        "morgan",
    ),
    issue(
        "Skill that files an issue from a CI failure",
        "todo",
        Priority::Low,
        "morgan-skills",
    ),
    issue(
        "Prepare the 1:1 with my manager",
        "todo",
        Priority::Medium,
        "personal",
    ),
    issue(
        "Paste an image straight into an issue",
        "backlog",
        Priority::None,
        "morgan",
    ),
    issue(
        "brew upgrade rebuilds the app every time",
        "backlog",
        Priority::None,
        "homebrew-tap",
    ),
    issue(
        "Summarize this week on Friday",
        "backlog",
        Priority::None,
        "personal",
    ),
    issue(
        "Ship the first tagged release of the tap",
        "done",
        Priority::Low,
        "homebrew-tap",
    ),
];
