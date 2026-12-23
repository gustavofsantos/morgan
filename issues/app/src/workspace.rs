//! The window's state: where the person is, what was last read, and the writes they make.

use std::collections::HashSet;
use std::sync::Arc;
use std::time::Duration;

use morgan_issues_model::{IssueKey, WorkspaceOp, Write};
use morgan_ui::kit::{App, AppContext, Context, Entity, FocusHandle, Subscription, Task, Window};

use crate::Backend;
use crate::data::{Data, fetch};
use crate::filter::Filter;
use crate::history::History;
use crate::issue::{IssuePage, PageRequest};
use crate::preferences::Preferences;
use crate::project_page::ProjectPage;
use crate::relation_dialog::add_relation;
use crate::settings::SettingsPage;

pub(crate) const KEY_CONTEXT: &str = "MorganIssues";

/// Binds the app's keys. Call it once.
pub fn init(cx: &mut App) {
    morgan_ui::actions::bind_keys(KEY_CONTEXT, cx);
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Layout {
    Board,
    List,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Screen {
    Board,
    Issue(IssueKey),
    Settings,
    /// The settings of the selected project.
    Project,
    /// The settings of the app.
    Preferences,
}

pub struct Workspace {
    pub(crate) backend: Arc<dyn Backend>,
    pub(crate) screen: Screen,
    pub(crate) layout: Layout,
    pub(crate) selected_board: Option<String>,
    /// The boards that existed before one was asked for, to open the one that is new.
    pub(crate) opening_new: Option<Vec<String>>,
    pub(crate) collapsed: HashSet<String>,
    pub(crate) data: Data,
    /// Why the last read failed, until one works.
    pub(crate) offline: Option<String>,
    pub(crate) issue_page: Entity<IssuePage>,
    pub(crate) settings_page: Entity<SettingsPage>,
    pub(crate) project_page: Entity<ProjectPage>,
    pub(crate) selected_project: Option<String>,
    pub(crate) preferences: Entity<Preferences>,
    pub(crate) filter: Filter,
    pub(crate) history: History,
    pub(crate) sidebar_hidden: bool,
    pub(crate) focus: FocusHandle,
    /// Grows with every read asked, so a late answer is dropped.
    asked: u64,
    _subscriptions: [Subscription; 7],
    _poll: Task<()>,
}

impl Workspace {
    pub fn new(backend: Arc<dyn Backend>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let issue_page = cx.new(|cx| IssuePage::new(window, cx));
        let settings_page = cx.new(|cx| SettingsPage::new(window, cx));
        let project_page = cx.new(|cx| ProjectPage::new(window, cx));
        let preferences = cx.new(|cx| Preferences::new(window, cx));
        let subscriptions = [
            cx.subscribe_in(
                &preferences,
                window,
                |this, _, write: &Write, window, cx| {
                    this.write(write.clone(), window, cx);
                },
            ),
            cx.subscribe_in(
                &project_page,
                window,
                |this, _, op: &WorkspaceOp, window, cx| {
                    this.operate(op.clone(), window, cx);
                },
            ),
            cx.subscribe_in(
                &issue_page,
                window,
                |this, _, op: &WorkspaceOp, window, cx| {
                    this.operate(op.clone(), window, cx);
                },
            ),
            cx.subscribe_in(
                &project_page,
                window,
                |this, _, write: &Write, window, cx| {
                    this.write(write.clone(), window, cx);
                },
            ),
            cx.subscribe_in(&issue_page, window, |this, _, write: &Write, window, cx| {
                this.write(write.clone(), window, cx);
            }),
            cx.subscribe_in(&issue_page, window, Self::answer),
            cx.subscribe_in(
                &settings_page,
                window,
                |this, _, write: &Write, window, cx| {
                    this.write(write.clone(), window, cx);
                },
            ),
        ];
        // What agents do shows up by itself.
        let poll = cx.spawn_in(window, async move |this, cx| {
            loop {
                cx.background_executor().timer(Duration::from_secs(1)).await;
                if this.update_in(cx, Self::refresh).is_err() {
                    break;
                }
            }
        });
        let focus = cx.focus_handle();
        focus.focus(window, cx);
        let mut workspace = Self {
            backend,
            screen: Screen::Board,
            layout: Layout::Board,
            selected_board: None,
            opening_new: None,
            collapsed: HashSet::new(),
            data: Data::default(),
            offline: None,
            issue_page,
            settings_page,
            project_page,
            selected_project: None,
            preferences,
            filter: Filter::default(),
            history: History::default(),
            sidebar_hidden: false,
            focus,
            asked: 0,
            _subscriptions: subscriptions,
            _poll: poll,
        };
        workspace.refresh(window, cx);
        workspace
    }

    /// What the issue's page asks that is not a write.
    fn answer(
        &mut self,
        _: &Entity<IssuePage>,
        request: &PageRequest,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        match request {
            PageRequest::Open(key) => self.open(Screen::Issue(*key), window, cx),
            PageRequest::AddRelation => add_relation(self, window, cx),
        }
    }

    /// Reads again what is on the screen.
    pub(crate) fn refresh(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.asked += 1;
        let asked = self.asked;
        let backend = Arc::clone(&self.backend);
        let selected = self.selected_board.clone();
        let screen = self.screen;
        cx.spawn_in(window, async move |this, cx| {
            let read = cx
                .background_spawn(async move { fetch(backend.as_ref(), selected, screen) })
                .await;
            // The window may be gone by now.
            drop(this.update_in(cx, |this, window, cx| {
                if this.asked == asked {
                    this.apply(read, window, cx);
                }
            }));
        })
        .detach();
    }
}
