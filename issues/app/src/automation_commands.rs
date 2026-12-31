//! What the owner asks of automations.

use morgan_issues_model::{Auth, AutomationOp, Command, IssueKey};
use morgan_ui::kit::{Context, Window};

use crate::Workspace;

impl Workspace {
    pub(crate) fn run_automation(
        &mut self,
        id: String,
        issue: Option<IssueKey>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        // The new run is the latest, which shows open.
        self.open_run = None;
        let op = AutomationOp::Run {
            auth: Auth::Owner,
            id,
            issue,
        };
        self.automate(op, window, cx);
    }

    pub(crate) fn automate(
        &mut self,
        op: AutomationOp,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.send(Command::Automation(op), window, cx);
    }
}
