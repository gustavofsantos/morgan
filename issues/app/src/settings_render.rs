//! What a board is for, its columns in the order work flows, and removing it.

use morgan_issues_model::{BoardView, ColumnPatch, ColumnView, Write};
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::input::Input;
use morgan_ui::kit::component::{ActiveTheme, IconName, Selectable, Sizable, StyledExt};
use morgan_ui::kit::{
    Context, InteractiveElement, IntoElement, ParentElement, Render, SharedString,
    StatefulInteractiveElement, Styled, Window, div,
};
use morgan_ui::layout::{field_row, muted, section};

use crate::settings::{Removing, SettingsPage};
use crate::text::issue_count;

impl Render for SettingsPage {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let Some(board) = self.board.clone() else {
            return div().flex_1().into_any_element();
        };
        let belongs = section(
            "Issues that belong here",
            "Agents read this to pick a board for a new issue.",
            cx,
        )
        .border_t_0()
        .pt_0()
        .child(field_row("Name", Input::new(self.name.input()), cx))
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
            "Work flows left to right. Select a column to edit it.",
            cx,
        )
        .child(self.render_lanes(&board, cx))
        .children(self.render_column_editor(&board, cx));
        let page = div()
            .v_flex()
            .w_full()
            .max_w_128()
            .gap_6()
            .p_6()
            .child(belongs)
            .child(columns)
            .child(self.render_remove_board(&board, cx));
        div()
            .id("settings")
            .h_flex()
            .items_start()
            .justify_center()
            .flex_1()
            .min_h_0()
            .overflow_y_scroll()
            .child(page)
            .into_any_element()
    }
}

impl SettingsPage {
    fn render_lanes(&self, board: &BoardView, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let lanes: Vec<_> = board
            .columns
            .iter()
            .map(|column| self.render_lane(column, board, cx))
            .collect();
        let id = board.id.clone();
        div().h_flex().flex_wrap().gap_2().children(lanes).child(
            Button::new("add-column")
                .ghost()
                .icon(IconName::Plus)
                .label("Add column")
                .on_click(cx.listener(move |_, _, _, cx| {
                    cx.emit(Write::AddColumn {
                        board: id.clone(),
                        name: "New column".to_owned(),
                        patch: ColumnPatch::default(),
                    });
                })),
        )
    }

    fn render_lane(
        &self,
        column: &ColumnView,
        board: &BoardView,
        cx: &mut Context<Self>,
    ) -> Button {
        let id = column.id.clone();
        let starts = board.new_issues_start_in == column.id;
        let content = div()
            .v_flex()
            .items_center()
            .child(div().font_semibold().child(column.name.clone()))
            .child(muted(issue_count(column.cards.len()), cx))
            .children(starts.then(|| muted("New issues start here", cx)));
        Button::new(SharedString::from(format!("lane-{id}")))
            .outline()
            .selected(self.column.as_ref() == Some(&column.id))
            .h_auto()
            .p_2()
            .child(content)
            .on_click(cx.listener(move |this, _, window, cx| {
                this.choose(id.clone(), window, cx);
            }))
    }

    fn render_remove_board(
        &self,
        board: &BoardView,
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
            .pt_4()
            .border_t_1()
            .border_color(cx.theme().border);
        if self.removing != Some(Removing::Board) {
            return row.child(
                Button::new("remove-board")
                    .ghost()
                    .small()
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
            row.child(muted(format!("Remove “{}”?", board.name), cx))
                .child(confirm_board("remove-now", "Remove", &id, None, cx).danger())
        } else if others.clone().next().is_none() {
            row.child(muted(
                "It has issues and there is no other board to move them to.",
                cx,
            ))
        } else {
            let targets: Vec<_> = others
                .map(|other| {
                    let to = Some(other.id.clone());
                    confirm_board(&format!("to-{}", other.id), &other.name, &id, to, cx)
                })
                .collect();
            row.child(muted(format!("Move its {} to", issue_count(count)), cx))
                .children(targets)
        };
        row.child(cancel(cx))
    }
}

fn confirm_board(
    button: &str,
    label: &str,
    board: &str,
    move_to: Option<String>,
    cx: &mut Context<SettingsPage>,
) -> Button {
    let board = board.to_owned();
    Button::new(SharedString::from(button.to_owned()))
        .small()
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
    Button::new("cancel-remove")
        .ghost()
        .small()
        .label("Cancel")
        .on_click(cx.listener(|this, _, _, cx| {
            this.removing = None;
            cx.notify();
        }))
}
