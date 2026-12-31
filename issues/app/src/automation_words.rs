//! An automation said in words: what starts it and what it can change.

use morgan_issues_model::{Access, Automation, BoardSummary, BoardView, Step, Trigger};

use crate::automation_step_words::{board_name, column_name};

pub(crate) fn starts(trigger: &Trigger, boards: &[BoardSummary], columns: &[BoardView]) -> String {
    match trigger {
        Trigger::Manual => "When you run it".to_owned(),
        Trigger::Column { board, column } => {
            let found = boards.iter().find(|one| one.id == *board);
            let named = found.map_or(board.as_str(), |one| one.name.as_str());
            let name = columns.iter().find(|one| one.id == *board).and_then(|one| {
                let mut all = one.columns.iter();
                all.find(|one| one.id == *column)
            });
            let column = name.map_or(column.as_str(), |one| one.name.as_str());
            format!("When an issue enters {column} on {named}")
        }
        Trigger::Schedule { days, at } => {
            if days.is_empty() {
                return format!("Every day at {at}");
            }
            let days: Vec<_> = days.iter().map(|day| format!("{day:?}")).collect();
            format!("{} at {at}", days.join(", "))
        }
    }
}

/// One thing a run can do to what is the owner's.
pub(crate) struct Change {
    pub text: String,
    /// Whether it goes beyond the steps shown.
    pub anything: bool,
    /// The agent that could be limited to reading.
    pub agent: Option<String>,
}

pub(crate) fn changes(automation: &Automation, boards: &[BoardView]) -> Vec<Change> {
    let mut found: Vec<Change> = Vec::new();
    collect(&mut found, &automation.steps, boards, &automation.when);
    found
}

fn collect(found: &mut Vec<Change>, steps: &[Step], boards: &[BoardView], when: &Trigger) {
    for step in steps {
        let mut limit = None;
        let (text, anything) = match step {
            Step::Agent(agent) => match agent.access {
                Access::ReadCode => continue,
                Access::EditCode => (format!("{} changes files", agent.name), false),
                Access::RunCommands => {
                    let name = &agent.name;
                    limit = Some(name.clone());
                    (format!("{name} can run any command on this computer"), true)
                }
            },
            Step::Parallel(steps) => {
                collect(found, steps, boards, when);
                continue;
            }
            Step::If(condition) => {
                collect(found, &condition.then, boards, when);
                collect(found, &condition.otherwise, boards, when);
                continue;
            }
            Step::Ask(ask) => {
                add(found, "Comments on the issue".to_owned(), false, None);
                collect(found, &ask.yes, boards, when);
                collect(found, &ask.no, boards, when);
                continue;
            }
            Step::Move(column) => {
                let column = column_name(boards, when, column);
                (format!("Moves the issue to {column}"), false)
            }
            Step::Comment(_) => ("Comments on the issue".to_owned(), false),
            Step::File(file) => {
                let board = board_name(boards, &file.board);
                (format!("Creates issues on {board}"), false)
            }
            Step::Run(command) => (format!("Runs `{command}` on this computer"), true),
        };
        add(found, text, anything, limit);
    }
}

/// Each thing once.
fn add(found: &mut Vec<Change>, text: String, anything: bool, agent: Option<String>) {
    if !found.iter().any(|change| change.text == text) {
        found.push(Change {
            text,
            anything,
            agent,
        });
    }
}
