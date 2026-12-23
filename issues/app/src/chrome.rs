//! The window's own controls: beside the traffic lights, in the sidebar or, without it, on top.

use morgan_ui::icon;
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::{Disableable, IconName, Sizable, StyledExt};
use morgan_ui::kit::{Context, IntoElement, ParentElement, Styled, div};

use crate::search::search;
use crate::{Workspace, dialogs};

/// A quiet square button holding one icon, named for who cannot see it.
pub(crate) fn tool(id: &'static str, name: &'static str) -> Button {
    Button::new(id)
        .ghost()
        .small()
        .accessibility_label(name)
        .tooltip(name)
}

impl Workspace {
    pub(crate) fn render_back_and_forward(
        &self,
        cx: &mut Context<Self>,
    ) -> impl IntoElement + use<> {
        div()
            .h_flex()
            .gap_0p5()
            .child(
                tool("back", "Back")
                    .icon(icon("arrow-left"))
                    .disabled(!self.history.can_go_back())
                    .on_click(cx.listener(|this, _, window, cx| this.go_back(window, cx))),
            )
            .child(
                tool("forward", "Forward")
                    .icon(icon("arrow-right"))
                    .disabled(!self.history.can_go_forward())
                    .on_click(cx.listener(|this, _, window, cx| this.go_forward(window, cx))),
            )
    }
}

pub(crate) fn toggle_and_search(cx: &mut Context<Workspace>) -> impl IntoElement + use<> {
    div()
        .h_flex()
        .gap_0p5()
        .child(
            tool("toggle-sidebar", "Toggle sidebar")
                .icon(icon("panel-left"))
                .on_click(cx.listener(|this, _, _, cx| {
                    this.sidebar_hidden = !this.sidebar_hidden;
                    cx.notify();
                })),
        )
        .child(
            tool("search", "Search")
                .icon(IconName::Search)
                .on_click(cx.listener(|this, _, window, cx| search(this, window, cx))),
        )
}

/// New issue as an icon, for when the sidebar and its row are hidden.
pub(crate) fn new_issue_icon(cx: &mut Context<Workspace>) -> Button {
    tool("new-issue", "New issue")
        .icon(icon("note-pencil"))
        .on_click(cx.listener(|this, _, window, cx| dialogs::new_issue(this, window, cx)))
}
