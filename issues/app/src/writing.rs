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
        self.send_then(command, window, cx, |_, _, _, _| {});
    }

    /// Sends, says why when refused, reads again, and hands the reply to `then`.
    pub(crate) fn send_then(
        &mut self,
        command: Command,
        window: &mut Window,
        cx: &mut Context<Self>,
        then: impl FnOnce(&mut Self, Reply, &mut Window, &mut Context<Self>) + 'static,
    ) {
        self.send_either(command, window, cx, |this, reply, window, cx| {
            if let Some(reply) = reply {
                then(this, reply, window, cx);
            }
        });
    }

    /// A change asked for on a whiteboard: its page is told when it is refused.
    pub(crate) fn write_whiteboard(
        &mut self,
        write: Write,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let command = Command::Write(Auth::Owner, write.clone());
        self.send_either(command, window, cx, move |this, reply, _, cx| {
            let Write::Whiteboard(write) = &write else {
                return;
            };
            let kept = reply.is_some();
            let page = this.whiteboard_page.clone();
            page.update(cx, |page, cx| page.answered(write, kept, cx));
        });
    }

    /// Sends, says why when refused, reads again, and hands `then` the reply, or nothing.
    fn send_either(
        &mut self,
        command: Command,
        window: &mut Window,
        cx: &mut Context<Self>,
        then: impl FnOnce(&mut Self, Option<Reply>, &mut Window, &mut Context<Self>) + 'static,
    ) {
        let backend = Arc::clone(&self.backend);
        cx.spawn_in(window, async move |this, cx| {
            let reply = cx
                .background_spawn(async move { backend.send(command) })
                .await;
            drop(this.update_in(cx, |this, window, cx| {
                let kept = match reply {
                    Ok(Reply::Failed(failure)) => Err(failure.message),
                    other => other,
                };
                let reply = kept
                    .map_err(|why| window.push_notification(Notification::error(why), cx))
                    .ok();
                then(this, reply, window, cx);
                this.refresh(window, cx);
            }));
        })
        .detach();
    }
}
