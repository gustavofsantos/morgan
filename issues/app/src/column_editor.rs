//! The rules of the selected column. The two checkboxes are enforced; the texts guide agents.

use morgan_issues_model::{BoardView, ColumnPatch, ColumnView, Write};
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::checkbox::Checkbox;
use morgan_ui::kit::component::input::Input;
use morgan_ui::kit::component::{ActiveTheme, Sizable, StyledExt};
use morgan_ui::kit::{AnyElement, Context, IntoElement, ParentElement, SharedString, Styled, div};
use morgan_ui::{
    icon,
    layout::{field_row, muted},
};

use crate::column_header::column_header;
use crate::column_mark::{mark_icon, mark_picker};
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
            .border_color(cx.theme().ring)
            .child(column_header(column, board, cx))
            .child(field_row("Name", Input::new(self.column_name.input()), cx))
            .child(field_row("Icon", icon_choice(column, board, cx), cx))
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
        if fixed_role(column, board).is_some() {
            return row;
        }
        let id = (board.id.clone(), column.id.clone());
        let count = column.cards.len();
        if self.removing != Some(Removing::Column) {
            return row.child(
                Button::new("remove-column")
                    .ghost()
                    .small()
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

/// The done column's sign is fixed; the others choose theirs.
fn icon_choice(
    column: &ColumnView,
    board: &BoardView,
    cx: &mut Context<SettingsPage>,
) -> AnyElement {
    let row = div().h_flex().gap_2().items_center();
    if let Some(role) = fixed_role(column, board) {
        let words = muted(role, cx).flex_1().min_w_0();
        let lock = icon("lock-simple")
            .small()
            .text_color(cx.theme().muted_foreground);
        return row
            .child(mark_icon(column.mark))
            .child(words)
            .child(lock)
            .into_any_element();
    }
    row.child(mark_picker(column.mark, column.chosen_mark, cx))
        .into_any_element()
}

/// What a column that is never removed says about itself.
fn fixed_role(column: &ColumnView, board: &BoardView) -> Option<&'static str> {
    if board.done_column == column.id {
        Some("This column marks issues as done. You can rename it, not remove it.")
    } else if board.new_issues_start_in == column.id {
        Some("This column is the backlog: new issues start here. You can rename it, not remove it.")
    } else {
        None
    }
}

fn removal((board, column): &(String, String), move_to: Option<String>) -> Write {
    Write::RemoveColumn {
        board: board.clone(),
        column: column.clone(),
        move_to,
    }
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
