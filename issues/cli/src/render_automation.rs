//! Automations as text.

use morgan_issues_model::{AutomationReport, AutomationSummary, Trigger};

pub(crate) fn listed(one: &AutomationSummary) -> String {
    let state = match one.problems {
        0 if one.enabled => "on".to_owned(),
        0 => "off".to_owned(),
        1 => "1 problem".to_owned(),
        many => format!("{many} problems"),
    };
    let when = one.when.as_ref().map_or_else(String::new, starts);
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
    if report.problems.is_empty() {
        lines.push("✓ Ready to run.".to_owned());
    }
    lines.extend(report.problems.iter().map(|problem| format!("✗ {problem}")));
    lines
}

fn starts(trigger: &Trigger) -> String {
    match trigger {
        Trigger::Manual => "when run".to_owned(),
        Trigger::Column { board, column } => format!("when an issue enters {board}/{column}"),
        Trigger::Schedule { days, at } => {
            let days = days.iter().map(|day| format!("{day:?} "));
            format!("at {} {at}", days.collect::<String>()).replace("at  ", "at ")
        }
    }
}
