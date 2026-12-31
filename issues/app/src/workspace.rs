//! The window's state: where the person is, what was last read, and the writes they make.

use std::collections::HashSet;
use std::sync::Arc;
use std::time::Duration;

use morgan_issues_model::{Automation, IssueKey};
use morgan_ui::frame::Frame;
use morgan_ui::kit::{App, AppContext, Context, Entity, FocusHandle, Subscription, Task, Window};
use serde::{Deserialize, Serialize};

use crate::Backend;
use crate::data::{Data, Open, fetch};
use crate::filter::Filter;
use crate::history::History;
use crate::issue::{IssuePage, PageRequest};
use crate::preferences::Preferences;
use crate::project_page::ProjectPage;
use crate::relation_dialog::add_relation;
use crate::remembered::Remembered;
use crate::settings::SettingsPage;
use crate::whiteboard_page::WhiteboardPage;
use crate::wiring::{PAGE_REQUESTS, Pages, subscriptions};

pub(crate) const KEY_CONTEXT: &str = "MorganIssues";

/// Binds the app's keys. Call it once.
pub fn init(cx: &mut App) {
    morgan_ui::actions::bind_keys(KEY_CONTEXT, cx);
}

#[derive(Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) enum Layout {
    #[default]
    Board,
    List,
}

#[derive(Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) enum Screen {
    #[default]
    Board,
    Issue(IssueKey),
    Settings,
    /// The settings of the selected project.
    Project,
    /// The settings of the app.
    Preferences,
    /// The issues set aside.
    Archived,
    /// The list of whiteboards.
    Whiteboards,
    /// The selected whiteboard.
    Whiteboard,
    /// The list of automations.
    Automations,
    /// The selected automation.
    Automation,
}

pub struct Workspace {
    pub(crate) backend: Arc<dyn Backend>,
    pub(crate) screen: Screen,
    pub(crate) layout: Layout,
    pub(crate) selected_board: Option<String>,
    /// The boards that existed before one was asked for, to open the one that is new.
    pub(crate) opening_new: Option<Vec<String>>,
    /// Columns folded or opened against how their sign starts them.
    pub(crate) flipped: HashSet<String>,
    pub(crate) data: Data,
    /// Why the last read failed, until one works.
    pub(crate) offline: Option<String>,
    pub(crate) issue_page: Entity<IssuePage>,
    pub(crate) settings_page: Entity<SettingsPage>,
    pub(crate) project_page: Entity<ProjectPage>,
    pub(crate) selected_project: Option<String>,
    pub(crate) whiteboard_page: Entity<WhiteboardPage>,
    pub(crate) selected_whiteboard: Option<String>,
    /// The whiteboards that existed before one was asked for, to open the one that is new.
    pub(crate) opening_whiteboard: Option<Vec<String>>,
    pub(crate) selected_automation: Option<String>,
    /// The run shown open, once the owner chooses one; empty for none.
    pub(crate) open_run: Option<String>,
    /// The issue the open automation's preview is about.
    pub(crate) plan_issue: Option<IssueKey>,
    /// The open automation before and after a step was removed: it can be taken back while
    /// nothing else changed it since.
    pub(crate) removed_step: Option<(Automation, Automation)>,
    pub(crate) preferences: Entity<Preferences>,
    pub(crate) filter: Filter,
    pub(crate) history: History,
    pub(crate) sidebar_hidden: bool,
    pub(crate) focus: FocusHandle,
    /// Where the window is, once it has been moved or sized.
    pub(crate) frame: Option<Frame>,
    /// The view as last written down.
    pub(crate) kept: Remembered,
    /// Grows with every read asked, so a late answer is dropped.
    asked: u64,
    _subscriptions: [Subscription; PAGE_REQUESTS],
    _poll: Task<()>,
}

impl Workspace {
    pub fn new(backend: Arc<dyn Backend>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let issue_page = cx.new(|cx| IssuePage::new(window, cx));
        let settings_page = cx.new(|cx| SettingsPage::new(window, cx));
        let project_page = cx.new(|cx| ProjectPage::new(window, cx));
        let whiteboard_page = cx.new(WhiteboardPage::new);
        let owner = cx.weak_entity();
        let preferences = cx.new(|cx| Preferences::new(owner, window, cx));
        let pages = Pages {
            preferences: &preferences,
            project: &project_page,
            issue: &issue_page,
            settings: &settings_page,
            whiteboard: &whiteboard_page,
        };
        let subscriptions = subscriptions(&pages, window, cx);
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
            flipped: HashSet::new(),
            data: Data::default(),
            offline: None,
            issue_page,
            settings_page,
            project_page,
            selected_project: None,
            whiteboard_page,
            selected_whiteboard: None,
            opening_whiteboard: None,
            selected_automation: None,
            open_run: None,
            plan_issue: None,
            removed_step: None,
            preferences,
            filter: Filter::default(),
            history: History::default(),
            sidebar_hidden: false,
            focus,
            frame: None,
            kept: Remembered::default(),
            asked: 0,
            _subscriptions: subscriptions,
            _poll: poll,
        };
        workspace.remember_the_view(window, cx);
        workspace.keep_on_close(window, cx);
        workspace.refresh(window, cx);
        workspace
    }

    /// What the issue's page asks that is not a write.
    pub(crate) fn answer(
        &mut self,
        _: &Entity<IssuePage>,
        request: &PageRequest,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        match request {
            PageRequest::Open(key) => self.open(Screen::Issue(*key), window, cx),
            PageRequest::AddRelation => add_relation(self, window, cx),
            PageRequest::Automation(op) => self.automate(op.clone(), window, cx),
        }
    }

    /// Reads again what is on the screen.
    pub(crate) fn refresh(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.asked += 1;
        let asked = self.asked;
        let backend = Arc::clone(&self.backend);
        let selected = self.selected_board.clone();
        let screen = self.screen;
        let open = Open {
            whiteboard: self.selected_whiteboard.clone(),
            automation: self.selected_automation.clone(),
            plan_issue: self.plan_issue,
        };
        cx.spawn_in(window, async move |this, cx| {
            let read = cx
                .background_spawn(async move { fetch(backend.as_ref(), selected, screen, open) })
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
