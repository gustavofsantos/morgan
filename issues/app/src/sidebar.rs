use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::{
    ActiveTheme, IconName, Selectable, Sizable, StyledExt, TitleBar, window_corner_radii,
};
use morgan_ui::kit::{
    Context, InteractiveElement, IntoElement, ParentElement, SharedString,
    StatefulInteractiveElement, Styled, Window, div,
};
use morgan_ui::{Side, icon, layout::muted, window_buttons};

use crate::chrome::toggle_and_search;
use crate::workspace::Screen;
use crate::{Workspace, dialogs};

impl Workspace {
    pub(crate) fn render_sidebar(
        &self,
        window: &Window,
        cx: &mut Context<Self>,
    ) -> impl IntoElement + use<> {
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
                    !matches!(
                        self.screen,
                        Screen::Project
                            | Screen::Preferences
                            | Screen::Whiteboards
                            | Screen::Whiteboard
                            | Screen::Automations
                            | Screen::Automation
                    ) && self.selected_board.as_ref() == Some(&board.id),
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
                        ),
                )
                .on_click(cx.listener(move |this, _, window, cx| {
                    this.open_board(id.clone(), window, cx);
                }));
            rows.push(row);
        }
        let body = div()
            .id("sidebar-body")
            .v_flex()
            .flex_1()
            .min_h_0()
            .overflow_y_scroll()
            .gap_1()
            .px_2()
            .pb_2()
            .children(self.data.board.is_some().then(|| new_issue_row(cx)))
            .children(self.list_rows(cx))
            .child(heading("Boards", add, cx))
            .children(rows)
            .child(self.render_projects(cx));
        // The window clips to a square: what paints into its corners rounds itself.
        let corners = window_corner_radii(window, cx);
        div()
            .id("sidebar")
            .rounded_tl(corners.top_left)
            .rounded_bl(corners.bottom_left)
            .v_flex()
            .w_56()
            .flex_none()
            .h_full()
            .bg(cx.theme().sidebar)
            .border_r_1()
            .border_color(cx.theme().sidebar_border)
            .child(self.render_sidebar_top(window, cx))
            .child(body)
            .child(div().px_2().pb_2().child(self.app_settings_row(cx)))
    }

    fn app_settings_row(&self, cx: &mut Context<Self>) -> Button {
        let content = div()
            .h_flex()
            .w_full()
            .gap_2()
            .items_center()
            .child(icon("settings"))
            .child("Settings");
        Button::new("app-settings")
            .ghost()
            .selected(self.screen == Screen::Preferences)
            .w_full()
            .child(content)
            .on_click(cx.listener(|this, _, window, cx| {
                this.open(Screen::Preferences, window, cx);
            }))
    }

    /// The rows that lead to a list, each chosen on the pages under it too.
    fn list_rows(&self, cx: &mut Context<Self>) -> Vec<Button> {
        let lists = [
            (
                "whiteboards-row",
                "chalkboard",
                "Whiteboards",
                Screen::Whiteboards,
                Screen::Whiteboard,
            ),
            (
                "automations-row",
                "lightning",
                "Automations",
                Screen::Automations,
                Screen::Automation,
            ),
        ];
        let rows = lists.into_iter().map(|(id, sign, label, to, under)| {
            let content = div()
                .h_flex()
                .w_full()
                .gap_2()
                .items_center()
                .child(icon(sign))
                .child(label);
            Button::new(id)
                .ghost()
                .selected(self.screen == to || self.screen == under)
                .w_full()
                .child(content)
                .on_click(cx.listener(move |this, _, window, cx| this.open(to, window, cx)))
        });
        let mut rows: Vec<_> = rows.collect();
        if let Some(last) = rows.pop() {
            rows.push(last.mb_3());
        }
        rows
    }

    /// The row beside the traffic lights.
    fn render_sidebar_top(
        &self,
        window: &Window,
        cx: &mut Context<Self>,
    ) -> impl IntoElement + use<> {
        let start = div()
            .h_flex()
            .gap_0p5()
            .children(window_buttons(Side::Left, window, cx))
            .child(toggle_and_search(cx));
        let row = div()
            .h_flex()
            .w_full()
            .justify_between()
            .items_center()
            .pr_2()
            .child(start)
            .child(self.render_back_and_forward(cx));
        let bar = TitleBar::new()
            .window_controls(false)
            .h_12()
            .border_b_0()
            .bg(cx.theme().sidebar)
            .child(row);
        // Only macOS draws anything on the left of the window.
        if cfg!(target_os = "macos") {
            bar
        } else {
            bar.pl_2()
        }
    }
}

fn new_issue_row(cx: &mut Context<Workspace>) -> Button {
    let content = div()
        .h_flex()
        .w_full()
        .gap_2()
        .items_center()
        .child(icon("note-pencil"))
        .child("New issue");
    Button::new("new-issue")
        .ghost()
        .w_full()
        .child(content)
        .on_click(cx.listener(|this, _, window, cx| dialogs::new_issue(this, window, cx)))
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
        .child(muted(title, cx).text_xs().font_semibold())
        .child(add)
}
