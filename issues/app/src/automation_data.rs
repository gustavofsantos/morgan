//! What the pages of automations read.

use morgan_issues_model::{
    AutomationOp, AutomationReport, AutomationRun, AutomationSummary, Command, Reply,
};

use crate::Backend;
use crate::workspace::Screen;

#[derive(Default, PartialEq)]
pub(crate) struct Automations {
    pub all: Vec<AutomationSummary>,
    /// The one open, its steps in words and its runs.
    pub open: Option<AutomationReport>,
    pub steps: Vec<String>,
    pub runs: Vec<AutomationRun>,
}

pub(crate) fn automations(
    backend: &dyn Backend,
    screen: Screen,
    open: Option<String>,
) -> Result<Automations, String> {
    let ask = |op| backend.send(Command::Automation(op));
    let mut read = Automations::default();
    if matches!(screen, Screen::Automations | Screen::Automation)
        && let Reply::Automations(all) = ask(AutomationOp::List)?
    {
        read.all = all;
    }
    // One that is gone answers with a failure: the list takes its place.
    if screen == Screen::Automation
        && let Some(id) = open
        && let Reply::Automation(report) = ask(AutomationOp::Show(id.clone()))?
    {
        read.open = Some(*report);
        let plan = AutomationOp::Plan {
            id: id.clone(),
            issue: None,
        };
        if let Reply::Plan(lines) = ask(plan)? {
            read.steps = lines;
        }
        if let Reply::Runs(runs) = ask(AutomationOp::Runs(Some(id)))? {
            read.runs = runs;
        }
    }
    Ok(read)
}
