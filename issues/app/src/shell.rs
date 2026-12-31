//! The window: sidebar, top bar and the page.

use morgan_ui::actions::{Find, NewItem};
use morgan_ui::button::primary;
use morgan_ui::kit::component::{ActiveTheme, StyledExt};
use morgan_ui::kit::{
    AnyElement, Context, InteractiveElement, IntoElement, ParentElement, Render, Styled, Window,
    div,
};
use morgan_ui::layout::muted;

use crate::search::search;
use crate::workspace::{KEY_CONTEXT, Layout, Screen};
use crate::{Workspace, dialogs};

impl Render for Workspace {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        div()
            .key_context(KEY_CONTEXT)
            .track_focus(&self.focus)
            .on_action(cx.listener(|this, _: &NewItem, window, cx| {
                dialogs::new_issue(this, window, cx);
            }))
            .on_action(cx.listener(|this, _: &Find, window, cx| search(this, window, cx)))
            .h_flex()
            .items_stretch()
            .size_full()
            // No background here: the Kit's root paints it, rounded with the window.
            .text_color(cx.theme().foreground)
            .text_sm()
            .children((!self.sidebar_hidden).then(|| self.render_sidebar(window, cx)))
            .child(
                div()
                    .v_flex()
                    .flex_1()
                    .min_w_0()
                    .h_full()
                    .child(self.render_topbar(window, cx))
                    .children(self.offline.clone().map(|message| {
                        div()
                            .px_4()
                            .py_2()
                            .text_color(cx.theme().danger)
                            .child(format!("Couldn’t read your issues: {message}"))
                    }))
                    .children(
                        (self.screen == Screen::Board)
                            .then(|| self.render_filtered(cx))
                            .flatten(),
                    )
                    .child(self.render_page(window, cx)),
            )
    }
}

impl Workspace {
    fn render_page(&mut self, window: &mut Window, cx: &mut Context<Self>) -> AnyElement {
        if self.screen == Screen::Project {
            return self.project_page.clone().into_any_element();
        }
        if self.screen == Screen::Preferences {
            return self.preferences.clone().into_any_element();
        }
        if self.screen == Screen::Archived {
            return self.render_archived(cx).into_any_element();
        }
        if self.screen == Screen::Whiteboards {
            return self.render_whiteboards(cx);
        }
        if self.screen == Screen::Whiteboard {
            return self.whiteboard_page.clone().into_any_element();
        }
        if self.screen == Screen::Automations {
            return self.render_automations(cx);
        }
        if self.screen == Screen::Automation {
            return self.render_automation(cx);
        }
        if self.data.board.is_none() {
            return no_board(cx).into_any_element();
        }
        match (self.screen, self.layout) {
            (Screen::Issue(_), _) => self.issue_page.clone().into_any_element(),
            (Screen::Settings, _) => self.settings_page.clone().into_any_element(),
            // The other pages returned above; naming them here makes a new one a compile error.
            (
                Screen::Board
                | Screen::Project
                | Screen::Preferences
                | Screen::Archived
                | Screen::Whiteboards
                | Screen::Whiteboard
                | Screen::Automations
                | Screen::Automation,
                Layout::Board,
            ) => self.render_board(window, cx),
            (
                Screen::Board
                | Screen::Project
                | Screen::Preferences
                | Screen::Archived
                | Screen::Whiteboards
                | Screen::Whiteboard
                | Screen::Automations
                | Screen::Automation,
                Layout::List,
            ) => self.render_list(cx).into_any_element(),
        }
    }
}

fn no_board(cx: &mut Context<Workspace>) -> impl IntoElement + use<> {
    div()
        .v_flex()
        .flex_1()
        .items_center()
        .justify_center()
        .gap_3()
        .child(div().font_semibold().child("No boards"))
        .child(muted(
            "A board holds your issues and the columns they go through.",
            cx,
        ))
        .child(
            primary("first-board")
                .label("New board…")
                .on_click(cx.listener(|this, _, window, cx| {
                    dialogs::new_board(this, window, cx);
                })),
        )
}
