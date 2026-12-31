//! Answering what is asked about automations.

use std::io;
use std::path::Path;

use morgan_issues_model::{
    AutomationOp, AutomationReport, AutomationSummary, BoardView, ErrorCode, Failure, Reply,
};

use crate::{check::problems, folder, parse::parse};

/// `dir` is the data folder, `boards` every board there is.
#[must_use]
pub fn answer(dir: &Path, op: &AutomationOp, boards: &[BoardView]) -> Reply {
    let answered = match op {
        AutomationOp::List => list(dir, boards).map(Reply::Automations),
        AutomationOp::Show(id) => folder::read(dir, id).map(|yaml| shown(report(id, yaml, boards))),
        AutomationOp::Check(yaml) => Ok(shown(report("", yaml.clone(), boards))),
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

fn missing(op: &AutomationOp) -> String {
    let id = match op {
        AutomationOp::Show(id) => id.as_str(),
        AutomationOp::List | AutomationOp::Check(_) => "",
    };
    format!("no automation `{id}`; see them with: mi automation list")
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
