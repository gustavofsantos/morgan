//! What the owner does with workspaces. The daemon runs git and the scripts, which takes a while.

use std::sync::Arc;

use morgan_issues_model::{Auth, Command, Reply, WorkspaceOp};
use morgan_ui::kit::component::WindowExt;
use morgan_ui::kit::component::notification::Notification;
use morgan_ui::kit::{AppContext, Context, Window};

use crate::Workspace;

impl Workspace {
    /// Says it is under way, then how it went, and reads again.
    pub(crate) fn operate(&mut self, op: WorkspaceOp, window: &mut Window, cx: &mut Context<Self>) {
        window.push_notification(Notification::info(under_way(&op)), cx);
        let backend = Arc::clone(&self.backend);
        let command = Command::Workspace(Auth::Owner, op);
        cx.spawn_in(window, async move |this, cx| {
            let reply = cx
                .background_spawn(async move { backend.send(command) })
                .await;
            drop(this.update_in(cx, |this, window, cx| {
                let note = match reply {
                    Ok(Reply::Workspace(report)) => Notification::success(report.message),
                    Ok(Reply::Failed(failure)) => Notification::error(failure.message),
                    Ok(_) => Notification::error("Unexpected reply"),
                    Err(message) => Notification::error(message),
                };
                window.push_notification(note, cx);
                this.refresh(window, cx);
            }));
        })
        .detach();
    }
}

fn under_way(op: &WorkspaceOp) -> String {
    match op {
        WorkspaceOp::Create { .. } => "Creating the workspace…".to_owned(),
        WorkspaceOp::Start(name) => format!("Starting {name}…"),
        WorkspaceOp::Stop(name) => format!("Stopping {name}…"),
        WorkspaceOp::Remove(name) => format!("Removing {name}…"),
        WorkspaceOp::Show(name) => format!("Reading {name}…"),
    }
}
