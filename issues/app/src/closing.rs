//! Closing the window or quitting keeps what is being typed on a whiteboard: it is written before
//! the app goes, as a write left to the background would go with it.

use std::cell::Cell;
use std::sync::Arc;

use morgan_issues_model::{Auth, Command, Reply, WhiteboardWrite, Write};
use morgan_ui::before_close;
use morgan_ui::kit::component::WindowExt;
use morgan_ui::kit::component::notification::Notification;
use morgan_ui::kit::{App, Context, Entity, Window};

use crate::Workspace;
use crate::backend::Backend;
use crate::whiteboard_page::WhiteboardPage;

impl Workspace {
    pub(crate) fn keep_on_close(&self, window: &Window, cx: &mut Context<Self>) {
        let page = self.whiteboard_page.clone();
        let backend = Arc::clone(&self.backend);
        // The write the person was already told could not be kept: closing again lets it go.
        let told: Cell<Option<Box<WhiteboardWrite>>> = Cell::new(None);
        before_close(window, cx, move |window, cx| {
            let Err((write, refused)) = keep(&page, &*backend, cx) else {
                return true;
            };
            if told.replace(Some(write.clone())) == Some(write) {
                return true;
            }
            let said = format!("{refused}. Close again to lose the text");
            window.push_notification(Notification::error(said), cx);
            false
        });
        // Quitting does not ask the window.
        cx.on_app_quit(|this, cx| {
            // Nothing can be said on the way out.
            drop(keep(&this.whiteboard_page, &*this.backend, cx));
            async {}
        })
        .detach();
    }
}

/// Writes what is being typed, and ends the typing only once it is kept.
fn keep(
    page: &Entity<WhiteboardPage>,
    backend: &dyn Backend,
    cx: &mut App,
) -> Result<(), (Box<WhiteboardWrite>, String)> {
    let Some(write) = page.read(cx).typed(cx) else {
        return Ok(());
    };
    let command = Command::Write(Auth::Owner, Write::Whiteboard(write.clone()));
    let refused = match backend.send(command) {
        Ok(Reply::Failed(failure)) => failure.message,
        Err(message) => message,
        Ok(_) => {
            page.update(cx, |page, _| page.editing = None);
            return Ok(());
        }
    };
    Err((Box::new(write), refused))
}
