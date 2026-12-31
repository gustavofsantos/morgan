//! Putting what was read on the screen.

use morgan_ui::kit::{Context, Window};

use crate::Workspace;
use crate::data::Data;
use crate::workspace::Screen;

impl Workspace {
    pub(crate) fn apply(
        &mut self,
        read: Result<Data, String>,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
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
        self.filter.drop_gone(&self.data);
        if self.open_new_board(window, cx) || self.open_new_whiteboard(window, cx) {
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
        if self.screen == Screen::Whiteboard {
            self.load_whiteboard(cx);
        }
        if self.screen == Screen::Automation && self.data.automations.open.is_none() {
            self.screen = Screen::Automations;
        }
        if let Some(settings) = self.data.settings.clone() {
            self.preferences
                .update(cx, |page, cx| page.load(settings, window, cx));
        }
        if let Some(board) = self.data.board.clone() {
            let boards = self.data.boards.clone();
            self.settings_page
                .update(cx, |page, cx| page.load(board, boards, window, cx));
        } else if !matches!(
            self.screen,
            Screen::Project
                | Screen::Preferences
                | Screen::Whiteboards
                | Screen::Whiteboard
                | Screen::Automations
                | Screen::Automation
        ) {
            self.screen = Screen::Board;
        }
        cx.notify();
    }

    /// Shows the selected project, or the board when it is gone.
    pub(crate) fn load_project(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let selected = self.selected_project.as_ref();
        let found = self.data.projects.iter().find(|p| Some(&p.id) == selected);
        let Some(project) = found.cloned() else {
            self.screen = Screen::Board;
            return;
        };
        self.project_page.update(cx, |page, cx| {
            page.load(project, &self.data.workspaces, window, cx);
        });
    }

    /// Shows the selected whiteboard, or the list when it is gone.
    fn load_whiteboard(&mut self, cx: &mut Context<Self>) {
        let Some(board) = self.data.whiteboard.clone() else {
            self.screen = Screen::Whiteboards;
            return;
        };
        self.whiteboard_page
            .update(cx, |page, cx| page.load(board, cx));
    }

    /// Turns to the whiteboard just created, once a read shows it.
    fn open_new_whiteboard(&mut self, window: &mut Window, cx: &mut Context<Self>) -> bool {
        let Some(before) = &self.opening_whiteboard else {
            return false;
        };
        let new = self.data.whiteboards.iter();
        let mut new = new.filter(|one| !before.contains(&one.id));
        let Some(id) = new.next().map(|one| one.id.clone()) else {
            return false;
        };
        self.opening_whiteboard = None;
        self.open_whiteboard(id, window, cx);
        true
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
}
