//! Closing the window keeps what is being typed on a whiteboard: it is written before the app
//! goes, as a write left to the background would go with it.

use std::sync::Arc;

use morgan_issues_model::{Auth, Command, Reply, Write};
use morgan_ui::kit::component::WindowExt;
use morgan_ui::kit::component::notification::Notification;
use morgan_ui::kit::{Context, Window};

use crate::Workspace;

impl Workspace {
    pub(crate) fn keep_on_close(&self, window: &mut Window, cx: &mut Context<Self>) {
        let page = self.whiteboard_page.clone();
        let backend = Arc::clone(&self.backend);
        window.on_window_should_close(cx, move |window, cx| {
            let typed = page.update(cx, |page, cx| page.take_typed(window, cx));
            let Some(write) = typed else {
                return true;
            };
            let command = Command::Write(Auth::Owner, Write::Whiteboard(write));
            let refused = match backend.send(command) {
                Ok(Reply::Failed(failure)) => failure.message,
                Err(message) => message,
                Ok(_) => return true,
            };
            // It stays open once, to say so.
            window.push_notification(Notification::error(refused), cx);
            false
        });
    }
}
