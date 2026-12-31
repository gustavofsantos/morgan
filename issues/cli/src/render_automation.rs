//! Automations as text.

use morgan_issues_model::{AutomationReport, AutomationRun, AutomationSummary, RunState, Trigger};

pub(crate) fn listed(one: &AutomationSummary) -> String {
    // One started by hand is neither on nor off.
    let by_hand = matches!(one.when, Some(Trigger::Manual));
    let state = match one.problems {
        0 if by_hand => "started by the owner".to_owned(),
        0 if one.enabled => "on".to_owned(),
        0 if one.changed => "off (its file changed)".to_owned(),
        0 => "off".to_owned(),
        1 => "1 problem".to_owned(),
        many => format!("{many} problems"),
    };
    let timed = one.when.as_ref().filter(|_| !by_hand);
    let when = timed.map_or_else(String::new, starts);
    format!("{} ({}): {state} {when}", one.id, one.name)
        .trim_end()
        .to_owned()
}

/// The file as written, then what is wrong with it.
pub(crate) fn shown(report: &AutomationReport) -> Vec<String> {
    let mut lines = Vec::new();
    if !report.id.is_empty() {
        lines.push(report.yaml.trim_end().to_owned());
        lines.push(String::new());
    }
    if report.changed {
        lines.push("Off: its file changed since the owner turned it on.".to_owned());
    }
    if report.problems.is_empty() {
        lines.push("✓ Ready to run.".to_owned());
    }
    lines.extend(report.problems.iter().map(|problem| format!("✗ {problem}")));
    lines
}

/// A run and each of its steps, with what was answered under it.
pub(crate) fn run(run: &AutomationRun) -> Vec<String> {
    let issue = run
        .issue
        .map_or_else(String::new, |key| format!(" on {key}"));
    let mut lines = vec![format!(
        "{} {}{issue}: {}",
        run.id,
        run.name,
        state(run.state)
    )];
    if !run.error.is_empty() {
        lines.push(format!("✗ {}", run.error));
    }
    for step in &run.steps {
        lines.push(format!("  {}: {}", step.label, state(step.state)));
        lines.extend(step.output.lines().map(|line| format!("    {line}")));
    }
    lines
}

const fn state(state: RunState) -> &'static str {
    match state {
        RunState::Running => "running",
        RunState::Waiting => "waiting for the owner",
        RunState::Done => "done",
        RunState::Failed => "failed",
        RunState::Stopped => "stopped",
    }
}

fn starts(trigger: &Trigger) -> String {
    match trigger {
        Trigger::Manual => String::new(),
        Trigger::Column { board, column } => format!("when an issue enters {board}/{column}"),
        Trigger::Schedule { days, at } => {
            let days = days.iter().map(|day| format!("{day:?} "));
            format!("at {} {at}", days.collect::<String>()).replace("at  ", "at ")
        }
    }
}
