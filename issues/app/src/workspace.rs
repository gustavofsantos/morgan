//! The window's state: where the person is, what was last read, and the writes they make.

use std::collections::HashSet;
use std::sync::Arc;
use std::time::Duration;

use morgan_issues_model::{IssueKey, Write};
use morgan_ui::kit::{App, AppContext, Context, Entity, FocusHandle, Subscription, Task, Window};

use crate::Backend;
use crate::data::{Data, fetch};
use crate::filter::Filter;
use crate::issue::{IssuePage, PageRequest};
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
    pub(crate) filter: Filter,
    pub(crate) focus: FocusHandle,
    /// Grows with every read asked, so a late answer is dropped.
    asked: u64,
    _subscriptions: [Subscription; 4],
    _poll: Task<()>,
}

impl Workspace {
    pub fn new(backend: Arc<dyn Backend>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let issue_page = cx.new(|cx| IssuePage::new(window, cx));
        let settings_page = cx.new(|cx| SettingsPage::new(window, cx));
        let project_page = cx.new(|cx| ProjectPage::new(window, cx));
        let subscriptions = [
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
            filter: Filter::default(),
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

    fn apply(&mut self, read: Result<Data, String>, window: &mut Window, cx: &mut Context<Self>) {
        let data = match read {
            Ok(data) => data,
            Err(message) => {
                self.offline = Some(message);
                cx.notify();
                return;
            }
        };
        if self.offline.take().is_none() && data == self.data {
            return;
        }
        self.data = data;
        if self.open_new_board(window, cx) {
            return;
        }
        self.selected_board = self.data.board.as_ref().map(|board| board.id.clone());
        if self.data.issue.is_some() {
            let data = &self.data;
            self.issue_page
                .update(cx, |page, cx| page.load(data, window, cx));
        } else if matches!(self.screen, Screen::Issue(_)) {
            self.screen = Screen::Board;
        }
        if self.screen == Screen::Project {
            self.load_project(window, cx);
        }
        if let Some(board) = self.data.board.clone() {
            let boards = self.data.boards.clone();
            self.settings_page
                .update(cx, |page, cx| page.load(board, boards, window, cx));
        } else if self.screen != Screen::Project {
            self.screen = Screen::Board;
        }
        cx.notify();
    }

    /// Shows the selected project, or the board when it is gone.
    fn load_project(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let selected = self.selected_project.as_ref();
        let found = self.data.projects.iter().find(|p| Some(&p.id) == selected);
        let Some(project) = found.cloned() else {
            self.screen = Screen::Board;
            return;
        };
        self.project_page
            .update(cx, |page, cx| page.load(project, window, cx));
    }

    /// Turns to the board just created, once a read shows it.
    fn open_new_board(&mut self, window: &mut Window, cx: &mut Context<Self>) -> bool {
        let Some(before) = &self.opening_new else {
            return false;
        };
        let new = self.data.boards.iter().find(|b| !before.contains(&b.id));
        let Some(id) = new.map(|board| board.id.clone()) else {
            return false;
        };
        self.opening_new = None;
        self.selected_board = Some(id);
        self.refresh(window, cx);
        true
    }

    pub(crate) fn open(&mut self, screen: Screen, window: &mut Window, cx: &mut Context<Self>) {
        match self.screen {
            Screen::Issue(_) => self.issue_page.update(cx, IssuePage::save),
            Screen::Settings => self.settings_page.update(cx, SettingsPage::save),
            Screen::Project => self.project_page.update(cx, ProjectPage::save),
            Screen::Board => {}
        }
        self.screen = screen;
        if let Screen::Issue(_) = screen {
            self.data.issue = None;
        }
        // The list of projects is already here: nothing new has to arrive for its page.
        if screen == Screen::Project {
            self.load_project(window, cx);
        }
        self.focus.focus(window, cx);
        self.refresh(window, cx);
        cx.notify();
    }

    pub(crate) fn open_board(&mut self, id: String, window: &mut Window, cx: &mut Context<Self>) {
        // Columns belong to their board.
        if self.selected_board.as_ref() != Some(&id) {
            self.filter.columns.clear();
        }
        self.selected_board = Some(id);
        self.open(Screen::Board, window, cx);
    }
}
