//! What the window asks to be done, always as the owner.

use std::sync::Arc;

use morgan_issues_model::{Auth, Command, Reply, Write};
use morgan_ui::kit::component::WindowExt;
use morgan_ui::kit::component::notification::Notification;
use morgan_ui::kit::{AppContext, Context, Window};

use crate::Workspace;

impl Workspace {
    /// Makes a change as the owner, says why when it is refused, and reads again.
    pub(crate) fn write(&mut self, write: Write, window: &mut Window, cx: &mut Context<Self>) {
        self.send(Command::Write(Auth::Owner, write), window, cx);
    }

    pub(crate) fn send(&mut self, command: Command, window: &mut Window, cx: &mut Context<Self>) {
        let backend = Arc::clone(&self.backend);
        cx.spawn_in(window, async move |this, cx| {
            let reply = cx
                .background_spawn(async move { backend.send(command) })
                .await;
            drop(this.update_in(cx, |this, window, cx| {
                let refusal = match reply {
                    Ok(Reply::Failed(failure)) => Some(failure.message),
                    Ok(_) => None,
                    Err(message) => Some(message),
                };
                if let Some(message) = refusal {
                    window.push_notification(Notification::error(message), cx);
                }
                this.refresh(window, cx);
            }));
        })
        .detach();
    }
}
