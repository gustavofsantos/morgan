use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::{ActiveTheme, IconName, Selectable, Sizable, StyledExt};
use morgan_ui::kit::{
    Context, InteractiveElement, IntoElement, ParentElement, SharedString,
    StatefulInteractiveElement, Styled, div,
};
use morgan_ui::{icon, layout::muted};

use crate::workspace::Screen;
use crate::{Workspace, dialogs};

impl Workspace {
    pub(crate) fn render_sidebar(&self, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let add = Button::new("new-board")
            .ghost()
            .xsmall()
            .icon(IconName::Plus)
            .accessibility_label("New board")
            .tooltip("New board…")
            .on_click(cx.listener(|this, _, window, cx| {
                dialogs::new_board(this, window, cx);
            }));
        let mut rows = Vec::new();
        for board in &self.data.boards {
            let id = board.id.clone();
            let row = Button::new(SharedString::from(format!("board-{id}")))
                .ghost()
                .selected(
                    self.screen != Screen::Project
                        && self.selected_board.as_ref() == Some(&board.id),
                )
                .w_full()
                .child(
                    div()
                        .h_flex()
                        .w_full()
                        .gap_2()
                        .items_center()
                        .child(icon("kanban"))
                        .child(
                            div()
                                .flex_1()
                                .min_w_0()
                                .truncate()
                                .child(board.name.clone()),
                        )
                        .child(muted(board.issue_count.to_string(), cx)),
                )
                .on_click(cx.listener(move |this, _, window, cx| {
                    this.open_board(id.clone(), window, cx);
                }));
            rows.push(row);
        }
        div()
            .id("sidebar")
            .v_flex()
            .w_56()
            .flex_none()
            .h_full()
            .overflow_y_scroll()
            .gap_1()
            .p_2()
            .bg(cx.theme().sidebar)
            .border_r_1()
            .border_color(cx.theme().sidebar_border)
            .child(heading("Boards", add, cx))
            .children(rows)
            .child(self.render_projects(cx))
    }
}

/// The name of a part of the sidebar, with the button that adds to it.
pub(crate) fn heading(
    title: &'static str,
    add: Button,
    cx: &mut Context<Workspace>,
) -> impl IntoElement + use<> {
    div()
        .h_flex()
        .justify_between()
        .items_center()
        .px_2()
        .child(muted(title, cx))
        .child(add)
}
