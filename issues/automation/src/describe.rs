//! Steps in words: what a plan says and what a run records.

use morgan_issues_model::{Access, AgentKind, Automation, BoardView, IssueKey, Step};

use crate::names::Names;

/// What the step does; `on` names the issue.
pub(crate) fn label(step: &Step, on: &str, names: &Names<'_>) -> String {
    match step {
        Step::Agent(agent) => {
            let by = match agent.by {
                AgentKind::Claude => "Claude",
                AgentKind::Cursor => "Cursor",
            };
            let may = match agent.access {
                Access::ReadCode => "to read the code",
                Access::EditCode => "to change the code",
                Access::RunCommands => "with leave to run any command",
            };
            format!("Ask {by} “{}” {may}", agent.name)
        }
        Step::Parallel(_) => "At the same time".to_owned(),
        Step::If(condition) => {
            format!("If {} says “{}”", condition.step, condition.says)
        }
        Step::Ask(ask) => asked(&ask.question),
        Step::Move(column) => format!("Move {on} to {}", names.column(column)),
        Step::Comment(text) => format!("Comment on {on}: {}", first_line(text)),
        Step::File(file) => {
            let board = names.board(&file.board);
            format!("Create an issue on {board}: {}", file.title)
        }
        Step::Run(command) => format!("Run `{}` on this computer", first_line(command)),
    }
}

/// What a step that asks is called.
pub(crate) fn asked(question: &str) -> String {
    format!("Ask you: {question}")
}

/// Every step, the ones inside others further in.
pub(crate) fn plan(
    automation: &Automation,
    issue: Option<IssueKey>,
    boards: &[BoardView],
) -> Vec<String> {
    let on = issue.map_or_else(|| "the issue".to_owned(), |key| key.to_string());
    let mut lines = Vec::new();
    let names = Names {
        boards,
        trigger: &automation.when,
    };
    list(&mut lines, &automation.steps, (&on, &names), "");
    lines
}

/// The issue's name, and what the ids are called.
type About<'a> = (&'a str, &'a Names<'a>);

fn list(lines: &mut Vec<String>, steps: &[Step], about: About<'_>, indent: &str) {
    for step in steps {
        lines.push(format!("{indent}{}", label(step, about.0, about.1)));
        let inner = format!("{indent}  ");
        match step {
            Step::Parallel(together) => list(lines, together, about, &inner),
            Step::If(condition) => {
                list(lines, &condition.then, about, &inner);
                otherwise(lines, &condition.otherwise, about, indent, "Otherwise");
            }
            Step::Ask(ask) => {
                otherwise(lines, &ask.yes, about, indent, "If you say yes");
                otherwise(lines, &ask.no, about, indent, "If you say no");
            }
            Step::Agent(_) | Step::Move(_) | Step::Comment(_) | Step::File(_) | Step::Run(_) => {}
        }
    }
}

fn otherwise(lines: &mut Vec<String>, steps: &[Step], about: About<'_>, indent: &str, word: &str) {
    if !steps.is_empty() {
        lines.push(format!("{indent}{word}"));
        list(lines, steps, about, &format!("{indent}  "));
    }
}

fn first_line(text: &str) -> &str {
    text.lines().next().unwrap_or_default()
}
