//! What the daemon would say of automations: one, its plan and runs, and what was asked of it.

use morgan_issues_model::{
    Access, AgentKind, AgentStep, Automation, AutomationOp, AutomationReport, AutomationRun,
    AutomationSummary, ErrorCode, Failure, Reply, Step, Trigger,
};

#[derive(Default)]
pub(crate) struct Automations {
    pub report: Option<AutomationReport>,
    pub runs: Vec<AutomationRun>,
    /// The runs and stops asked for.
    pub asked: Vec<AutomationOp>,
    /// What a run or a stop is refused with.
    pub refusal: Option<String>,
}

impl Automations {
    pub(crate) fn answer(&mut self, op: &AutomationOp) -> Reply {
        let gone = || failed("no such automation");
        match op {
            AutomationOp::List => Reply::Automations(self.report.iter().map(summary).collect()),
            AutomationOp::Show(_) | AutomationOp::Check(_) => {
                let report = self.report.clone();
                report.map_or_else(gone, |one| Reply::Automation(Box::new(one)))
            }
            AutomationOp::Plan { .. } => Reply::Plan(vec![
                "Ask Claude “Look” with leave to run any command".to_owned(),
                "  Move the issue to done".to_owned(),
            ]),
            AutomationOp::Runs(_) => Reply::Runs(self.runs.clone()),
            AutomationOp::Waiting => {
                let waiting = self.runs.iter().filter(|run| run.question.is_some());
                Reply::Runs(waiting.cloned().collect())
            }
            AutomationOp::Save { id, automation, .. } => {
                self.asked.push(op.clone());
                let mut report = crew(Trigger::Manual, Vec::new());
                report.id = id.clone().unwrap_or_else(|| "new".to_owned());
                report.automation = Some(automation.as_ref().clone());
                self.report = Some(report.clone());
                Reply::Automation(Box::new(report))
            }
            AutomationOp::Run { .. }
            | AutomationOp::Stop { .. }
            | AutomationOp::Answer { .. }
            | AutomationOp::Remove { .. }
            | AutomationOp::Enable { .. } => {
                self.asked.push(op.clone());
                let refusal = self.refusal.as_deref();
                refusal.map_or_else(|| Reply::Done("Done".to_owned()), failed)
            }
        }
    }
}

fn failed(message: &str) -> Reply {
    Reply::Failed(Failure {
        code: ErrorCode::Invalid,
        message: message.to_owned(),
    })
}

fn summary(report: &AutomationReport) -> AutomationSummary {
    let automation = report.automation.as_ref();
    AutomationSummary {
        id: report.id.clone(),
        name: automation.map_or_else(|| report.id.clone(), |one| one.name.clone()),
        enabled: false,
        changed: report.changed,
        when: automation.map(|one| one.when.clone()),
        problems: report.problems.len(),
    }
}

/// An automation called "Review crew" that starts on `when` and takes `steps`.
pub(crate) fn crew(when: Trigger, steps: Vec<Step>) -> AutomationReport {
    let automation = Automation {
        name: "Review crew".to_owned(),
        enabled: false,
        when,
        steps,
    };
    AutomationReport {
        id: "crew".to_owned(),
        yaml: String::new(),
        changed: false,
        comments: false,
        automation: Some(automation),
        problems: Vec::new(),
    }
}

pub(crate) fn agent(access: Access) -> Step {
    Step::Agent(AgentStep {
        name: "Look".to_owned(),
        by: AgentKind::Claude,
        access,
        prompt: "Look.".to_owned(),
    })
}
