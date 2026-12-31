//! How the person left the window, kept so that it opens the same way. What was being typed and the
//! pages to go back to are not part of it.

use std::collections::HashSet;

use morgan_ui::frame::Frame;
use morgan_ui::kit::{Context, Window};
use serde::{Deserialize, Serialize};

use crate::filter::Filter;
use crate::issue::{Folded, IssuePage, Shown};
use crate::workspace::{Layout, Screen};
use crate::{Backend, Workspace};

/// A field missing from what was kept, or all of it when it cannot be read, is as on a first run.
#[derive(Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub(crate) struct Remembered {
    screen: Screen,
    layout: Layout,
    board: Option<String>,
    project: Option<String>,
    whiteboard: Option<String>,
    automation: Option<String>,
    filter: Filter,
    flipped: HashSet<String>,
    sidebar_hidden: bool,
    activity: Shown,
    folded: Folded,
    properties_hidden: bool,
    window: Option<Frame>,
}

impl Remembered {
    pub(crate) fn read(backend: &dyn Backend) -> Self {
        let kept = backend.recall();
        kept.and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or_default()
    }
}

/// Where the window was when the app was last used.
pub fn window_frame(backend: &dyn Backend) -> Option<Frame> {
    Remembered::read(backend).window
}

impl Workspace {
    /// Puts the window as it was, then keeps every change to it.
    pub(crate) fn remember_the_view(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let was = Remembered::read(self.backend.as_ref());
        self.restore(was, cx);
        self.kept = self.view(cx);
        cx.observe_self(Self::keep).detach();
        let page = self.issue_page.clone();
        cx.observe(&page, |this, _, cx| this.keep(cx)).detach();
        cx.observe_window_bounds(window, |this, window, cx| {
            this.frame = Some(Frame::of(window));
            this.keep(cx);
        })
        .detach();
    }

    fn restore(&mut self, was: Remembered, cx: &mut Context<Self>) {
        self.screen = was.screen;
        self.layout = was.layout;
        self.selected_board = was.board;
        self.selected_project = was.project;
        self.selected_whiteboard = was.whiteboard;
        self.selected_automation = was.automation;
        self.filter = was.filter;
        self.flipped = was.flipped;
        self.sidebar_hidden = was.sidebar_hidden;
        self.frame = was.window;
        self.issue_page.update(cx, |page: &mut IssuePage, _| {
            page.shown = was.activity;
            page.folded = was.folded;
            page.properties_hidden = was.properties_hidden;
        });
    }

    fn view(&self, cx: &mut Context<Self>) -> Remembered {
        let page = self.issue_page.read(cx);
        Remembered {
            screen: self.screen,
            layout: self.layout,
            board: self.selected_board.clone(),
            project: self.selected_project.clone(),
            whiteboard: self.selected_whiteboard.clone(),
            automation: self.selected_automation.clone(),
            filter: self.filter.clone(),
            flipped: self.flipped.clone(),
            sidebar_hidden: self.sidebar_hidden,
            activity: page.shown,
            folded: page.folded,
            properties_hidden: page.properties_hidden,
            window: self.frame,
        }
    }

    fn keep(&mut self, cx: &mut Context<Self>) {
        let now = self.view(cx);
        if now == self.kept {
            return;
        }
        let written = serde_json::to_string(&now)
            .map_err(|error| error.to_string())
            .and_then(|text| self.backend.remember(&text));
        if let Err(message) = written {
            eprintln!("morgan-issues: the view was not kept: {message}");
        }
        self.kept = now;
    }
}
