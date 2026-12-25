//! Setting an issue aside, with a way back offered at once.

use morgan_issues_model::{IssueKey, Write};
use morgan_ui::cooldown::cooled;
use morgan_ui::kit::component::WindowExt;
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::notification::Notification;
use morgan_ui::kit::{Context, Window};

use crate::Workspace;
use crate::workspace::Screen;

impl Workspace {
    pub(crate) fn file_away(
        &mut self,
        issue: IssueKey,
        archived: bool,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.write(Write::ArchiveIssue { issue, archived }, window, cx);
        if !archived {
            return;
        }
        if self.screen == Screen::Issue(issue) {
            self.open(Screen::Board, window, cx);
        }
        let owner = cx.weak_entity();
        let note =
            Notification::success(format!("{issue} archived")).action(move |_, window, cx| {
                let owner = owner.clone();
                let undo = Button::new("undo-archive").link().label("Undo").on_click(
                    move |_, window, cx| {
                        // The window can be gone only while it closes.
                        drop(owner.update(cx, |this, cx| {
                            this.file_away(issue, false, window, cx);
                        }));
                    },
                );
                cooled(undo, "cool-undo", window, cx)
            });
        window.push_notification(note, cx);
    }
}
