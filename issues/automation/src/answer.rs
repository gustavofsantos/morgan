//! Answering what is asked about automations.

use std::io;
use std::path::Path;

use morgan_issues_model::{
    AutomationOp, AutomationReport, AutomationSummary, BoardView, ErrorCode, Failure, IssueKey,
    Reply,
};

use crate::runner::Runner;
use crate::{check::problems, describe::plan, folder, history, parse::parse};

impl Runner {
    /// Answers anything asked about automations.
    #[must_use]
    pub fn answer(&self, op: &AutomationOp) -> Reply {
        let dir = &self.means.dir;
        let boards = || self.means.tracker.boards();
        let answered = match op {
            AutomationOp::List => list(dir, &boards()).map(Reply::Automations),
            AutomationOp::Show(id) => {
                folder::read(dir, id).map(|yaml| shown(report(id, yaml, &boards())))
            }
            AutomationOp::Check(yaml) => {
                folder::fits(yaml).map(|()| shown(report("", yaml.clone(), &boards())))
            }
            AutomationOp::Plan { id, issue } => {
                folder::read(dir, id).map(|yaml| planned(&report(id, yaml, &boards()), *issue))
            }
            AutomationOp::Runs(id) => history::list(dir, id.as_deref()).map(Reply::Runs),
            AutomationOp::Run { auth, id, issue } => Ok(self
                .start(auth, id, *issue)
                .map_or_else(Reply::Failed, |run| Reply::Run(Box::new(run)))),
            AutomationOp::Stop { auth, run } => Ok(self
                .stop(auth, run)
                .map_or_else(Reply::Failed, |()| Reply::Done("Stopping.".to_owned()))),
        };
        answered.unwrap_or_else(|error| {
            let (code, message) = if error.kind() == io::ErrorKind::NotFound {
                (ErrorCode::NotFound, missing(op))
            } else {
                (ErrorCode::Internal, error.to_string())
            };
            Reply::Failed(Failure { code, message })
        })
    }
}

fn missing(op: &AutomationOp) -> String {
    let id = match op {
        AutomationOp::Show(id) | AutomationOp::Plan { id, .. } => id.as_str(),
        AutomationOp::List
        | AutomationOp::Check(_)
        | AutomationOp::Run { .. }
        | AutomationOp::Stop { .. }
        | AutomationOp::Runs(_) => "",
    };
    format!("no automation `{id}`; see them with: mi automation list")
}

/// The steps in words, then what keeps them from running.
fn planned(report: &AutomationReport, issue: Option<IssueKey>) -> Reply {
    let steps = report.automation.as_ref();
    let mut lines = steps.map_or_else(Vec::new, |automation| plan(automation, issue));
    let problems = report.problems.iter();
    lines.extend(problems.map(|problem| format!("Not ready: {problem}")));
    Reply::Plan(lines)
}

fn shown(report: AutomationReport) -> Reply {
    Reply::Automation(Box::new(report))
}

fn report(id: &str, yaml: String, boards: &[BoardView]) -> AutomationReport {
    let (automation, problems) = match parse(&yaml) {
        Ok(automation) => {
            let found = problems(&automation, boards);
            (Some(automation), found)
        }
        Err(message) => (None, vec![message]),
    };
    AutomationReport {
        id: id.to_owned(),
        yaml,
        automation,
        problems,
    }
}

/// One that cannot be read is listed with its problem, not left out.
fn list(dir: &Path, boards: &[BoardView]) -> io::Result<Vec<AutomationSummary>> {
    let summary = |id: String| {
        let yaml = folder::read(dir, &id);
        let found = yaml.map(|yaml| report(&id, yaml, boards));
        let (automation, problems) =
            found.map_or((None, 1), |found| (found.automation, found.problems.len()));
        let name = automation.as_ref().map(|one| one.name.clone());
        AutomationSummary {
            name: name.unwrap_or_else(|| id.clone()),
            enabled: automation.as_ref().is_some_and(|one| one.enabled),
            when: automation.map(|one| one.when),
            problems,
            id,
        }
    };
    Ok(folder::ids(dir)?.into_iter().map(summary).collect())
}
