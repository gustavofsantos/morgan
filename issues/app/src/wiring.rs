//! What each page asks of the window, and the focus it keeps.

use morgan_issues_model::{WorkspaceOp, Write};
use morgan_ui::kit::{Context, Entity, Subscription, Window};

use crate::Workspace;
use crate::issue::IssuePage;
use crate::preferences::Preferences;
use crate::project_page::ProjectPage;
use crate::settings::{OpenBoard, SettingsPage};
use crate::whiteboard_page::WhiteboardPage;
use crate::workspace::Screen;

/// How many subscriptions the pages take.
pub(crate) const PAGE_REQUESTS: usize = 10;

/// The pages that ask for something.
pub(crate) struct Pages<'a> {
    pub(crate) preferences: &'a Entity<Preferences>,
    pub(crate) project: &'a Entity<ProjectPage>,
    pub(crate) issue: &'a Entity<IssuePage>,
    pub(crate) settings: &'a Entity<SettingsPage>,
    pub(crate) whiteboard: &'a Entity<WhiteboardPage>,
}

pub(crate) fn subscriptions(
    pages: &Pages<'_>,
    window: &mut Window,
    cx: &mut Context<Workspace>,
) -> [Subscription; PAGE_REQUESTS] {
    [
        // A dialog gives the focus back to where it was, which may be gone: the window takes it, or
        // no shortcut would work.
        cx.on_focus_lost(window, |this, window, cx| this.focus.focus(window, cx)),
        cx.subscribe_in(
            pages.preferences,
            window,
            |this, _, write: &Write, window, cx| {
                this.write(write.clone(), window, cx);
            },
        ),
        cx.subscribe_in(
            pages.project,
            window,
            |this, _, op: &WorkspaceOp, window, cx| {
                this.operate(op.clone(), window, cx);
            },
        ),
        cx.subscribe_in(
            pages.issue,
            window,
            |this, _, op: &WorkspaceOp, window, cx| {
                this.operate(op.clone(), window, cx);
            },
        ),
        cx.subscribe_in(
            pages.project,
            window,
            |this, _, write: &Write, window, cx| {
                this.write(write.clone(), window, cx);
            },
        ),
        cx.subscribe_in(pages.issue, window, |this, _, write: &Write, window, cx| {
            this.write(write.clone(), window, cx);
        }),
        cx.subscribe_in(pages.issue, window, Workspace::answer),
        cx.subscribe_in(
            pages.settings,
            window,
            |this, _, write: &Write, window, cx| {
                this.write(write.clone(), window, cx);
            },
        ),
        cx.subscribe_in(pages.settings, window, |this, _, _: &OpenBoard, _, cx| {
            this.screen = Screen::Board;
            cx.notify();
        }),
        cx.subscribe_in(
            pages.whiteboard,
            window,
            |this, _, write: &Write, window, cx| {
                this.write_whiteboard(write.clone(), window, cx);
            },
        ),
    ]
}
