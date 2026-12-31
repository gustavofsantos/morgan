//! What the pages of automations read.

use morgan_issues_model::{
    AutomationOp, AutomationReport, AutomationRun, AutomationSummary, BoardSummary, BoardView,
    Command, IssueKey, Read, Reply,
};

use crate::Backend;
use crate::workspace::Screen;

#[derive(Default, PartialEq)]
pub(crate) struct Automations {
    pub all: Vec<AutomationSummary>,
    /// The one open, what it would do on the issue chosen, and its runs.
    pub open: Option<AutomationReport>,
    pub plan: Vec<String>,
    /// Every board with its columns, to choose among.
    pub boards: Vec<BoardView>,
    pub runs: Vec<AutomationRun>,
}

pub(crate) fn automations(
    backend: &dyn Backend,
    screen: Screen,
    open: Option<String>,
    issue: Option<IssueKey>,
    boards: &[BoardSummary],
) -> Result<Automations, String> {
    let ask = |op| backend.send(Command::Automation(op));
    let mut read = Automations::default();
    if matches!(screen, Screen::Automations | Screen::Automation)
        && let Reply::Automations(all) = ask(AutomationOp::List)?
    {
        read.all = all;
    }
    // To say boards and columns by name, and to choose among them.
    if matches!(screen, Screen::Automations | Screen::Automation) {
        for board in boards {
            if let Reply::Board(view) =
                backend.send(Command::Read(Read::Board(board.id.clone())))?
            {
                read.boards.push(view);
            }
        }
    }
    // One that is gone answers with a failure: the list takes its place.
    if screen == Screen::Automation
        && let Some(id) = open
        && let Reply::Automation(report) = ask(AutomationOp::Show(id.clone()))?
    {
        read.open = Some(*report);
        let plan = AutomationOp::Plan {
            id: id.clone(),
            issue,
        };
        if issue.is_some()
            && let Reply::Plan(lines) = ask(plan)?
        {
            read.plan = lines;
        }
        if let Reply::Runs(runs) = ask(AutomationOp::Runs(Some(id)))? {
            read.runs = runs;
        }
    }
    Ok(read)
}
