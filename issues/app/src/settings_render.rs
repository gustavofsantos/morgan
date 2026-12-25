//! What a board is for, its columns in the order work flows, and removing it.

use morgan_issues_model::{BoardView, ColumnPatch, ColumnView, Write};
use morgan_ui::button::{danger, primary, quiet, secondary};
use morgan_ui::cooldown::cooled;
use morgan_ui::icon;
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::input::Input;
use morgan_ui::kit::component::{ActiveTheme, IconName, Sizable, StyledExt};
use morgan_ui::kit::{
    Context, IntoElement, ParentElement, Render, SharedString, Styled, Window, div,
    prelude::FluentBuilder,
};
use morgan_ui::layout::{field_row, muted, page, section, title_input};

use crate::column_drag::draggable_lane;
use crate::settings::{OpenBoard, Removing, SettingsPage};
use crate::text::issue_count;

impl Render for SettingsPage {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let Some(board) = self.board.clone() else {
            return div().flex_1().into_any_element();
        };
        let header = div()
            .h_flex()
            .items_center()
            .gap_3()
            .child(title_input(self.name.input()))
            .child(
                primary("open-board")
                    .label("Open board")
                    .on_click(cx.listener(|_, _, _, cx| cx.emit(OpenBoard))),
            );
        let belongs = section(
            "Issues that belong here",
            "Agents read this to pick a board for a new issue.",
        )
        .child(field_row(
            "What this board is for",
            Input::new(self.purpose.input()),
            cx,
        ))
        .child(field_row(
            "Create an issue here when",
            Input::new(self.create_when.input()),
            cx,
        ));
        let columns = section(
            "Columns",
            "Work flows left to right. Drag to reorder, or select a column to edit it.",
        )
        .child(self.render_lanes(&board, cx))
        .children(self.render_column_editor(&board, window, cx));
        let content = div()
            .child(header)
            .child(belongs)
            .child(columns)
            .child(self.render_remove_board(&board, window, cx));
        page("settings", content)
    }
}

impl SettingsPage {
    fn render_lanes(&self, board: &BoardView, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let lanes: Vec<_> = board
            .columns
            .iter()
            .enumerate()
            .map(|(at, column)| draggable_lane(self.render_lane(column, board, cx), board, at, cx))
            .collect();
        let id = board.id.clone();
        let add = Button::new("add-column")
            .outline()
            .border_dashed()
            .h_32()
            .icon(IconName::Plus)
            .accessibility_label("Add column")
            .tooltip("Add column")
            .on_click(cx.listener(move |_, _, _, cx| {
                cx.emit(Write::AddColumn {
                    board: id.clone(),
                    name: "New column".to_owned(),
                    patch: ColumnPatch::default(),
                });
            }));
        div()
            .h_flex()
            .flex_wrap()
            .items_stretch()
            .gap_2()
            .children(lanes)
            .child(add)
    }

    fn render_lane(
        &self,
        column: &ColumnView,
        board: &BoardView,
        cx: &mut Context<Self>,
    ) -> Button {
        let id = column.id.clone();
        let starts = board.new_issues_start_in == column.id;
        let pill = div()
            .w_full()
            .py_0p5()
            .rounded_full()
            .bg(cx.theme().border)
            .text_center()
            .font_semibold()
            .truncate()
            .child(column.name.clone());
        let entry = starts.then(|| {
            div()
                .w_full()
                .p_1()
                .rounded(cx.theme().radius)
                .border_1()
                .border_dashed()
                .border_color(cx.theme().foreground)
                .text_xs()
                .whitespace_normal()
                .child("New issues start here")
        });
        let chosen = self.column.as_ref() == Some(&column.id);
        let border = if chosen {
            cx.theme().ring
        } else {
            cx.theme().transparent
        };
        let content = div()
            .v_flex()
            .size_full()
            .gap_2()
            .p_2()
            .rounded(cx.theme().radius_lg)
            .bg(cx.theme().muted)
            .border_2()
            .border_color(border)
            .child(pill)
            .children(entry)
            .child(div().flex_1())
            .child(div().h_flex().justify_end().items_center().h_4().children(
                (starts || board.done_column == column.id).then(|| {
                    icon("lock-simple")
                        .small()
                        .text_color(cx.theme().muted_foreground)
                }),
            ));
        let fixed = starts || board.done_column == column.id;
        Button::new(SharedString::from(format!("lane-{id}")))
            .when(fixed, |lane| lane.tooltip("Can be renamed, not removed"))
            .ghost()
            .flex_1()
            .min_w_32()
            .h_32()
            .p_0()
            .accessibility_label(column.name.clone())
            .child(content)
            .on_click(cx.listener(move |this, _, window, cx| {
                this.choose(id.clone(), window, cx);
            }))
    }

    fn render_remove_board(
        &self,
        board: &BoardView,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> impl IntoElement + use<> {
        let id = board.id.clone();
        let count: usize = board.columns.iter().map(|column| column.cards.len()).sum();
        let row = div()
            .h_flex()
            .flex_wrap()
            .justify_end()
            .items_center()
            .gap_2()
            .pt_4();
        if self.removing != Some(Removing::Board) {
            return row.child(
                quiet("remove-board", cx)
                    .text_color(cx.theme().danger)
                    .label("Remove board…")
                    .on_click(cx.listener(|this, _, _, cx| {
                        this.removing = Some(Removing::Board);
                        cx.notify();
                    })),
            );
        }
        let others = self.boards.iter().filter(|other| other.id != board.id);
        let row = if count == 0 {
            let remove = confirm_board(danger("remove-now"), "Remove", &id, None, cx);
            row.child(muted(format!("Remove “{}”?", board.name), cx))
                .child(cooled(remove, "cool-remove-board", window, cx))
        } else if others.clone().next().is_none() {
            row.child(muted(
                "It has issues and there is no other board to move them to.",
                cx,
            ))
        } else {
            let targets: Vec<_> = others
                .map(|other| {
                    let to = Some(other.id.clone());
                    let button = secondary(SharedString::from(format!("to-{}", other.id)));
                    let move_and_remove = confirm_board(button, &other.name, &id, to, cx);
                    let key = SharedString::from(format!("cool-to-{}", other.id));
                    cooled(move_and_remove, key, window, cx)
                })
                .collect();
            row.child(muted(format!("Move its {} to", issue_count(count)), cx))
                .children(targets)
        };
        row.child(cancel(cx))
    }
}

fn confirm_board(
    button: Button,
    label: &str,
    board: &str,
    move_to: Option<String>,
    cx: &mut Context<SettingsPage>,
) -> Button {
    let board = board.to_owned();
    button
        .label(label.to_owned())
        .on_click(cx.listener(move |this, _, _, cx| {
            this.removing = None;
            cx.emit(Write::RemoveBoard {
                board: board.clone(),
                move_to: move_to.clone(),
            });
        }))
}

pub(crate) fn cancel(cx: &mut Context<SettingsPage>) -> Button {
    quiet("cancel-remove", cx)
        .label("Cancel")
        .on_click(cx.listener(|this, _, _, cx| {
            this.removing = None;
            cx.notify();
        }))
}
