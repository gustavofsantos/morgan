//! Answering what is asked about automations.

use std::io;
use std::path::Path;

use morgan_issues_model::{
    Auth, AutomationOp, AutomationReport, AutomationSummary, BoardView, ErrorCode, Failure,
    IssueKey, Reply,
};

use crate::approval::{self, Standing};
use crate::comments::has_comments;
use crate::refusal::{owner, refused};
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
            AutomationOp::Show(id) => match folder::read(dir, id) {
                Ok(yaml) => Ok(shown(standing(dir, report(id, yaml, &boards())))),
                // It is there and cannot be read: its page says why.
                Err(error) if error.kind() != io::ErrorKind::NotFound => {
                    Ok(shown(AutomationReport {
                        id: id.clone(),
                        yaml: String::new(),
                        changed: false,
                        comments: false,
                        automation: None,
                        problems: vec![error.to_string()],
                    }))
                }
                Err(error) => Err(error),
            },
            AutomationOp::Check(yaml) => {
                folder::fits(yaml).map(|()| shown(report("", yaml.clone(), &boards())))
            }
            AutomationOp::Plan { id, issue } => folder::read(dir, id).map(|yaml| {
                let boards = boards();
                planned(&report(id, yaml, &boards), *issue, &boards)
            }),
            AutomationOp::Waiting => Ok(Reply::Runs(self.waiting())),
            AutomationOp::Runs(id) => history::list(dir, id.as_deref()).map(Reply::Runs),
            AutomationOp::Run { auth, id, issue } => Ok(self
                .start(auth, id, *issue)
                .map_or_else(Reply::Failed, |run| Reply::Run(Box::new(run)))),
            AutomationOp::Enable { auth, id, on } => Ok(self
                .enable(auth, id, *on)
                .map_or_else(Reply::Failed, |said| Reply::Done(said.to_owned()))),
            AutomationOp::Answer {
                auth,
                run,
                question,
                yes,
            } => Ok(self
                .reply(auth, run, *question, *yes)
                .map_or_else(Reply::Failed, |()| Reply::Done("Answered.".to_owned()))),
            AutomationOp::Save {
                auth,
                id,
                automation,
            } => Ok(self
                .save(auth, id.as_deref(), automation)
                .map_or_else(Reply::Failed, |id| self.answer(&AutomationOp::Show(id)))),
            AutomationOp::Remove { auth, id } => Ok(self
                .remove(auth, id)
                .map_or_else(Reply::Failed, |()| Reply::Done("Deleted.".to_owned()))),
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

impl Runner {
    /// Only one that is ready is turned on.
    fn enable(&self, auth: &Auth, id: &str, on: bool) -> Result<&'static str, Failure> {
        owner(auth, "turns an automation on or off")?;
        let invalid = |message| refused(ErrorCode::Invalid, message);
        let dir = &self.means.dir;
        let yaml = folder::read(dir, id)
            .map_err(|error| refused(ErrorCode::NotFound, format!("`{id}`: {error}")))?;
        if on {
            let automation = parse(&yaml).map_err(invalid)?;
            if let Some(problem) = problems(&automation, &self.means.tracker.boards()).first() {
                return Err(invalid(format!("it is not ready to run: {problem}")));
            }
        }
        let kept = if on {
            approval::turn_on(dir, id, &yaml)
        } else {
            approval::turn_off(dir, id)
        };
        kept.map_err(|error| refused(ErrorCode::Internal, error.to_string()))?;
        self.tick();
        Ok(if on { "Turned on." } else { "Turned off." })
    }
}

fn missing(op: &AutomationOp) -> String {
    let id = match op {
        AutomationOp::Show(id) | AutomationOp::Plan { id, .. } => id.as_str(),
        AutomationOp::List
        | AutomationOp::Check(_)
        | AutomationOp::Run { .. }
        | AutomationOp::Enable { .. }
        | AutomationOp::Answer { .. }
        | AutomationOp::Save { .. }
        | AutomationOp::Remove { .. }
        | AutomationOp::Stop { .. }
        | AutomationOp::Waiting
        | AutomationOp::Runs(_) => "",
    };
    format!("no automation `{id}`; see them with: mi automation list")
}

/// The steps in words, then what keeps them from running.
fn planned(report: &AutomationReport, issue: Option<IssueKey>, boards: &[BoardView]) -> Reply {
    let steps = report.automation.as_ref();
    let mut lines = steps.map_or_else(Vec::new, |automation| plan(automation, issue, boards));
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
        changed: false,
        comments: has_comments(&yaml),
        yaml,
        automation,
        problems,
    }
}

/// Says whether it is on: what the file itself says about that counts for nothing.
fn standing(dir: &Path, mut report: AutomationReport) -> AutomationReport {
    let standing = approval::standing(dir, &report.id, &report.yaml);
    if let Some(automation) = &mut report.automation {
        automation.enabled = standing == Standing::On;
    }
    report.changed = standing == Standing::Changed;
    report
}

/// One that cannot be read is listed with its problem, not left out.
fn list(dir: &Path, boards: &[BoardView]) -> io::Result<Vec<AutomationSummary>> {
    let summary = |id: String| {
        let yaml = folder::read(dir, &id);
        let found = yaml.map(|yaml| standing(dir, report(&id, yaml, boards)));
        let changed = found.as_ref().is_ok_and(|found| found.changed);
        let (automation, problems) =
            found.map_or((None, 1), |found| (found.automation, found.problems.len()));
        let name = automation.as_ref().map(|one| one.name.clone());
        AutomationSummary {
            name: name.unwrap_or_else(|| id.clone()),
            enabled: automation.as_ref().is_some_and(|one| one.enabled),
            changed,
            when: automation.map(|one| one.when),
            problems,
            id,
        }
    };
    Ok(folder::ids(dir)?.into_iter().map(summary).collect())
}
