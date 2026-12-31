//! Steps in words: what a plan says and what a run records.

use morgan_issues_model::{Access, AgentKind, Automation, IssueKey, Step};

/// What the step does; `on` names the issue.
pub(crate) fn label(step: &Step, on: &str) -> String {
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
        Step::Ask(ask) => format!("Ask you: {}", ask.question),
        Step::Move(column) => format!("Move {on} to {column}"),
        Step::Comment(text) => format!("Comment on {on}: {}", first_line(text)),
        Step::File(file) => format!("Create an issue on {}: {}", file.board, file.title),
        Step::Run(command) => format!("Run `{}` on this computer", first_line(command)),
    }
}

/// Every step, the ones inside others further in.
pub(crate) fn plan(automation: &Automation, issue: Option<IssueKey>) -> Vec<String> {
    let on = issue.map_or_else(|| "the issue".to_owned(), |key| key.to_string());
    let mut lines = Vec::new();
    list(&mut lines, &automation.steps, &on, "");
    lines
}

fn list(lines: &mut Vec<String>, steps: &[Step], on: &str, indent: &str) {
    for step in steps {
        lines.push(format!("{indent}{}", label(step, on)));
        let inner = format!("{indent}  ");
        match step {
            Step::Parallel(together) => list(lines, together, on, &inner),
            Step::If(condition) => {
                list(lines, &condition.then, on, &inner);
                otherwise(lines, &condition.otherwise, on, indent, "Otherwise");
            }
            Step::Ask(ask) => {
                list(lines, &ask.yes, on, &inner);
                otherwise(lines, &ask.no, on, indent, "If you say no");
            }
            Step::Agent(_) | Step::Move(_) | Step::Comment(_) | Step::File(_) | Step::Run(_) => {}
        }
    }
}

fn otherwise(lines: &mut Vec<String>, steps: &[Step], on: &str, indent: &str, word: &str) {
    if !steps.is_empty() {
        lines.push(format!("{indent}{word}"));
        list(lines, steps, on, &format!("{indent}  "));
    }
}

fn first_line(text: &str) -> &str {
    text.lines().next().unwrap_or_default()
}
