//! What each page asks of the window.

use morgan_issues_model::{WorkspaceOp, Write};
use morgan_ui::kit::{Context, Entity, Subscription, Window};

use crate::Workspace;
use crate::document::{DocumentPage, OpenIssue};
use crate::issue::IssuePage;
use crate::preferences::Preferences;
use crate::project_page::ProjectPage;
use crate::settings::{OpenBoard, SettingsPage};
use crate::workspace::Screen;

/// How many subscriptions the pages take.
pub(crate) const PAGE_REQUESTS: usize = 10;

/// The pages that ask for something.
pub(crate) struct Pages<'a> {
    pub(crate) preferences: &'a Entity<Preferences>,
    pub(crate) project: &'a Entity<ProjectPage>,
    pub(crate) issue: &'a Entity<IssuePage>,
    pub(crate) settings: &'a Entity<SettingsPage>,
    pub(crate) document: &'a Entity<DocumentPage>,
}

pub(crate) fn subscriptions(
    pages: &Pages<'_>,
    window: &mut Window,
    cx: &mut Context<Workspace>,
) -> [Subscription; PAGE_REQUESTS] {
    [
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
            pages.document,
            window,
            |this, _, write: &Write, window, cx| {
                this.write(write.clone(), window, cx);
            },
        ),
        cx.subscribe_in(
            pages.document,
            window,
            |this, _, open: &OpenIssue, window, cx| {
                this.open(Screen::Issue(open.0), window, cx);
            },
        ),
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
    ]
}
