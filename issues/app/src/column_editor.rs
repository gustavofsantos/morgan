//! The rules of the selected column. The two checkboxes are enforced; the texts guide agents.

use morgan_issues_model::{BoardPatch, BoardView, ColumnPatch, ColumnView, Write};
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::checkbox::Checkbox;
use morgan_ui::kit::component::input::Input;
use morgan_ui::kit::component::{ActiveTheme, Disableable, IconName, Sizable, StyledExt};
use morgan_ui::kit::{Context, IntoElement, ParentElement, SharedString, Styled, div};
use morgan_ui::layout::{field_row, muted};

use crate::column_mark::mark_picker;
use crate::settings::{Removing, SettingsPage};
use crate::settings_render::cancel;
use crate::text::issue_count;

impl SettingsPage {
    pub(crate) fn render_column_editor(
        &self,
        board: &BoardView,
        cx: &mut Context<Self>,
    ) -> Option<impl IntoElement + use<>> {
        let column = self.selected()?;
        let editor = div()
            .v_flex()
            .gap_2()
            .p_3()
            .rounded(cx.theme().radius_lg)
            .border_1()
            .border_color(cx.theme().border)
            .child(column_header(column, board, cx))
            .child(field_row("Name", Input::new(self.column_name.input()), cx))
            .child(field_row(
                "Icon",
                div()
                    .h_flex()
                    .child(mark_picker(column.mark, column.chosen_mark, cx)),
                cx,
            ))
            .child(field_row(
                "What this column is for",
                Input::new(self.column_purpose.input()),
                cx,
            ))
            .child(field_row(
                "An issue enters when",
                Input::new(self.enter_when.input()),
                cx,
            ))
            .child(field_row(
                "It leaves when",
                Input::new(self.leave_when.input()),
                cx,
            ))
            .child(rule(
                "agents-move",
                "Agents can move issues here",
                column.agents_can_move_here,
                |value| ColumnPatch {
                    agents_can_move_here: Some(value),
                    ..ColumnPatch::default()
                },
                cx,
            ))
            .child(rule(
                "needs-comment",
                "Moving here requires a comment",
                column.requires_comment,
                |value| ColumnPatch {
                    requires_comment: Some(value),
                    ..ColumnPatch::default()
                },
                cx,
            ))
            .child(self.render_remove_column(column, board, cx));
        Some(editor)
    }

    fn render_remove_column(
        &self,
        column: &ColumnView,
        board: &BoardView,
        cx: &mut Context<Self>,
    ) -> impl IntoElement + use<> {
        let row = div()
            .h_flex()
            .flex_wrap()
            .justify_end()
            .items_center()
            .gap_2()
            .pt_2();
        let id = (board.id.clone(), column.id.clone());
        let count = column.cards.len();
        if self.removing != Some(Removing::Column) {
            let only = board.columns.len() == 1;
            return row.child(
                Button::new("remove-column")
                    .ghost()
                    .small()
                    .disabled(only)
                    .text_color(cx.theme().danger)
                    .label(if count == 0 {
                        "Remove column"
                    } else {
                        "Remove column…"
                    })
                    .on_click(cx.listener(move |this, _, _, cx| {
                        if count == 0 {
                            cx.emit(removal(&id, None));
                        } else {
                            this.removing = Some(Removing::Column);
                            cx.notify();
                        }
                    })),
            );
        }
        let targets: Vec<_> = board
            .columns
            .iter()
            .filter(|other| other.id != column.id)
            .map(|other| {
                let (id, to) = (id.clone(), other.id.clone());
                Button::new(SharedString::from(format!("into-{}", other.id)))
                    .small()
                    .label(other.name.clone())
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.removing = None;
                        cx.emit(removal(&id, Some(to.clone())));
                    }))
            })
            .collect();
        row.child(muted(format!("Move its {} to", issue_count(count)), cx))
            .children(targets)
            .child(cancel(cx))
    }
}

fn column_header(
    column: &ColumnView,
    board: &BoardView,
    cx: &mut Context<SettingsPage>,
) -> impl IntoElement + use<> {
    let at = board.columns.iter().position(|c| c.id == column.id);
    let at = at.unwrap_or(0);
    let starts = board.new_issues_start_in == column.id;
    let (id, intake) = (board.id.clone(), column.id.clone());
    let start = Button::new("start-here")
        .small()
        .disabled(starts)
        .label(if starts {
            "New issues start here"
        } else {
            "Start new issues here"
        })
        .on_click(cx.listener(move |_, _, _, cx| {
            let patch = BoardPatch {
                intake: Some(intake.clone()),
                ..BoardPatch::default()
            };
            cx.emit(Write::EditBoard {
                board: id.clone(),
                patch,
            });
        }));
    div()
        .h_flex()
        .items_center()
        .gap_2()
        .child(div().flex_1().font_semibold().child(column.name.clone()))
        .child(start)
        .child(shift(
            "move-left",
            IconName::ChevronLeft,
            at.checked_sub(1),
            cx,
        ))
        .child(shift(
            "move-right",
            IconName::ChevronRight,
            Some(at + 1).filter(|to| *to < board.columns.len()),
            cx,
        ))
}

fn removal((board, column): &(String, String), move_to: Option<String>) -> Write {
    Write::RemoveColumn {
        board: board.clone(),
        column: column.clone(),
        move_to,
    }
}

/// An arrow that moves the column one place.
fn shift(
    id: &'static str,
    arrow: IconName,
    to: Option<usize>,
    cx: &mut Context<SettingsPage>,
) -> Button {
    let label = if id == "move-left" {
        "Move column left"
    } else {
        "Move column right"
    };
    Button::new(id)
        .small()
        .ghost()
        .icon(arrow)
        .accessibility_label(label)
        .tooltip(label)
        .disabled(to.is_none())
        .on_click(cx.listener(move |this, _, _, cx| {
            let patch = ColumnPatch {
                position: to,
                ..ColumnPatch::default()
            };
            this.change_column(patch, cx);
        }))
}

fn rule(
    id: &'static str,
    label: &'static str,
    checked: bool,
    patch: fn(bool) -> ColumnPatch,
    cx: &mut Context<SettingsPage>,
) -> Checkbox {
    Checkbox::new(id)
        .label(label)
        .checked(checked)
        .on_change(cx.listener(move |this, value: &bool, _, cx| {
            this.change_column(patch(*value), cx);
        }))
}
