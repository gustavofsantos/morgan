//! Moving between pages, and going back and forward through the ones seen.

use morgan_ui::kit::{Context, Window};

use crate::Workspace;
use crate::document::DocumentPage;
use crate::issue::IssuePage;
use crate::preferences::Preferences;
use crate::project_page::ProjectPage;
use crate::settings::SettingsPage;
use crate::workspace::Screen;

/// What is on screen.
#[derive(Clone, PartialEq, Eq)]
pub(crate) struct Place {
    screen: Screen,
    board: Option<String>,
    project: Option<String>,
}

#[derive(Default)]
pub(crate) struct History {
    behind: Vec<Place>,
    ahead: Vec<Place>,
}

impl History {
    pub(crate) fn can_go_back(&self) -> bool {
        !self.behind.is_empty()
    }

    pub(crate) fn can_go_forward(&self) -> bool {
        !self.ahead.is_empty()
    }
}

impl Workspace {
    fn here(&self) -> Place {
        Place {
            screen: self.screen,
            board: self.selected_board.clone(),
            project: self.selected_project.clone(),
        }
    }

    pub(crate) fn open(&mut self, screen: Screen, window: &mut Window, cx: &mut Context<Self>) {
        let to = Place {
            screen,
            ..self.here()
        };
        self.visit(to, window, cx);
    }

    pub(crate) fn open_board(&mut self, id: String, window: &mut Window, cx: &mut Context<Self>) {
        let to = Place {
            screen: Screen::Board,
            board: Some(id),
            ..self.here()
        };
        self.visit(to, window, cx);
    }

    pub(crate) fn open_project(&mut self, id: String, window: &mut Window, cx: &mut Context<Self>) {
        let to = Place {
            screen: Screen::Project,
            project: Some(id),
            ..self.here()
        };
        self.visit(to, window, cx);
    }

    pub(crate) fn go_back(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(to) = self.history.behind.pop() {
            let from = self.here();
            self.history.ahead.push(from);
            self.show(to, window, cx);
        }
    }

    pub(crate) fn go_forward(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if let Some(to) = self.history.ahead.pop() {
            let from = self.here();
            self.history.behind.push(from);
            self.show(to, window, cx);
        }
    }

    /// Goes somewhere new: what was ahead is forgotten.
    fn visit(&mut self, to: Place, window: &mut Window, cx: &mut Context<Self>) {
        let from = self.here();
        if from != to {
            self.history.behind.push(from);
            self.history.ahead.clear();
        }
        self.show(to, window, cx);
    }

    fn show(&mut self, place: Place, window: &mut Window, cx: &mut Context<Self>) {
        match self.screen {
            Screen::Issue(_) => self.issue_page.update(cx, IssuePage::save),
            Screen::Settings => self.settings_page.update(cx, SettingsPage::save),
            Screen::Project => self.project_page.update(cx, ProjectPage::save),
            Screen::Preferences => self.preferences.update(cx, Preferences::save),
            Screen::Document(_) => self.document_page.update(cx, DocumentPage::save),
            Screen::Board | Screen::Archived | Screen::Documents => {}
        }
        // Columns belong to their board.
        if self.selected_board != place.board {
            self.filter.columns.clear();
        }
        self.screen = place.screen;
        self.selected_board = place.board;
        self.selected_project = place.project;
        if let Screen::Issue(_) = self.screen {
            self.data.issue = None;
        }
        if let Screen::Document(_) = self.screen {
            self.data.document = None;
        }
        // The list of projects is already here: nothing new has to arrive for its page.
        if self.screen == Screen::Project {
            self.load_project(window, cx);
        }
        self.focus.focus(window, cx);
        self.refresh(window, cx);
        cx.notify();
    }
}
