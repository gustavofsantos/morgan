//! The rules of the selected column. The two checkboxes are enforced; the texts guide agents.

use morgan_issues_model::{BoardView, ColumnPatch, ColumnView, Write};
use morgan_ui::button::{quiet, secondary};
use morgan_ui::cooldown::cooled;
use morgan_ui::kit::component::checkbox::Checkbox;
use morgan_ui::kit::component::input::Input;
use morgan_ui::kit::component::{ActiveTheme, StyledExt};
use morgan_ui::kit::{Context, IntoElement, ParentElement, SharedString, Styled, Window, div};
use morgan_ui::layout::{field_row, muted};

use crate::column_header::column_header;
use crate::column_mark::mark_picker;
use crate::settings::{Removing, SettingsPage};
use crate::settings_render::cancel;
use crate::text::issue_count;

impl SettingsPage {
    pub(crate) fn render_column_editor(
        &self,
        board: &BoardView,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Option<impl IntoElement + use<>> {
        let column = self.selected()?;
        let editor =
            div()
                .v_flex()
                .gap_2()
                .child(column_header(column, board, cx))
                .child(field_row("Name", Input::new(self.column_name.input()), cx))
                .children((!is_fixed(column, board)).then(|| {
                    field_row("Icon", mark_picker(column.mark, column.chosen_mark, cx), cx)
                }))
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
                .child(self.render_remove_column(column, board, window, cx));
        Some(editor)
    }

    fn render_remove_column(
        &self,
        column: &ColumnView,
        board: &BoardView,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> impl IntoElement + use<> {
        let row = div()
            .h_flex()
            .flex_wrap()
            .justify_end()
            .items_center()
            .gap_2()
            .pt_2();
        // The backlog and the done column are never removed; their lane says so.
        if is_fixed(column, board) {
            return row;
        }
        let id = (board.id.clone(), column.id.clone());
        let count = column.cards.len();
        if self.removing != Some(Removing::Column) {
            return row.child(
                quiet("remove-column", cx)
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
                let button = secondary(SharedString::from(format!("into-{}", other.id)))
                    .label(other.name.clone())
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.removing = None;
                        cx.emit(removal(&id, Some(to.clone())));
                    }));
                let key = SharedString::from(format!("cool-into-{}", other.id));
                cooled(button, key, window, cx)
            })
            .collect();
        row.child(muted(format!("Move its {} to", issue_count(count)), cx))
            .children(targets)
            .child(cancel(cx))
    }
}

/// The backlog and the done column are never removed.
fn is_fixed(column: &ColumnView, board: &BoardView) -> bool {
    board.done_column == column.id || board.new_issues_start_in == column.id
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
