//! A text the daemon refused is not lost: it goes back to where it was typed.

use morgan_issues_model::{WhiteboardItem, WhiteboardWrite};
use morgan_ui::kit::{App, Context, Window};

use crate::whiteboard_page::WhiteboardPage;
use crate::whiteboard_text::Target;

/// Text sent to be kept, until it is known to be.
pub(crate) struct Sent {
    pub(crate) write: WhiteboardWrite,
    pub(crate) whiteboard: String,
    pub(crate) target: Target,
    pub(crate) typed: String,
    /// The item as it was, when one was typed on.
    pub(crate) was: Option<WhiteboardItem>,
    pub(crate) refused: bool,
}

impl WhiteboardPage {
    /// A write was kept, and its text need not be held on to; or it was refused, and the text
    /// waits to go back to where it was typed.
    pub(crate) fn answered(&mut self, write: &WhiteboardWrite, kept: bool, cx: &mut Context<Self>) {
        if kept {
            self.sent.retain(|sent| sent.write != *write);
            return;
        }
        let waiting = self.sent.iter_mut();
        for sent in waiting.filter(|sent| sent.write == *write) {
            sent.refused = true;
        }
        cx.notify();
    }

    /// The texts that were refused and are in no editor, on any whiteboard.
    pub(crate) fn unkept(&self) -> Vec<WhiteboardWrite> {
        let refused = self.sent.iter().filter(|sent| sent.refused);
        refused.map(|sent| sent.write.clone()).collect()
    }

    /// Puts a refused text back in its editor, once its whiteboard is shown and nothing else is
    /// being typed. It does not take the focus, which may be in a search or a dialog by now.
    pub(crate) fn restore(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.editing.is_some() {
            return;
        }
        let here = &self.board.id;
        let found = self
            .sent
            .iter()
            .position(|sent| sent.refused && sent.whiteboard == *here);
        let Some(sent) = found.map(|place| self.sent.remove(place)) else {
            return;
        };
        let mut target = sent.target;
        if let (Target::Item(id), Some(was)) = (&target, sent.was) {
            match self.board.items.iter_mut().find(|item| item.id == *id) {
                // Shown as kept when it was sent: it is not.
                Some(item) if item.text == sent.typed.trim() => item.text = was.text,
                Some(_) => {}
                // Removed meanwhile: the text becomes a new one in its place.
                None => target = Target::New(was.kind, was.x, was.y, Some(was.color)),
            }
        }
        self.edit(target, sent.typed, window, cx);
    }

    /// Another whiteboard takes the page: what is in an editor waits for this one to come back.
    pub(crate) fn set_aside(&mut self, cx: &App) {
        let write = self.typed(cx);
        let (Some(editing), Some(write)) = (self.editing.take(), write) else {
            return;
        };
        let was = match &editing.target {
            Target::Item(id) => self.board.items.iter().find(|item| item.id == *id),
            Target::New(..) => None,
        };
        self.sent.push(Sent {
            write,
            whiteboard: self.board.id.clone(),
            was: was.cloned(),
            typed: editing.input.read(cx).value().to_string(),
            target: editing.target,
            refused: true,
        });
    }
}
