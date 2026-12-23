//! The top of a column's editor: its name, what it is to the board and where it stands.

use morgan_issues_model::{BoardPatch, BoardView, ColumnPatch, ColumnView, Write};
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::{Disableable, IconName, Sizable, StyledExt};
use morgan_ui::kit::{Context, IntoElement, ParentElement, Styled, div};

use crate::settings::SettingsPage;

pub(crate) fn column_header(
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
        .child(finish(column, board, cx))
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

/// Says that this column means finished, or makes it the one that does.
fn finish(column: &ColumnView, board: &BoardView, cx: &mut Context<SettingsPage>) -> Button {
    let done = board.done_column == column.id;
    let (id, chosen) = (board.id.clone(), column.id.clone());
    Button::new("done-here")
        .small()
        .disabled(done)
        .label(if done {
            "Issues are done here"
        } else {
            "Finish issues here"
        })
        .on_click(cx.listener(move |_, _, _, cx| {
            let patch = BoardPatch {
                done: Some(chosen.clone()),
                ..BoardPatch::default()
            };
            cx.emit(Write::EditBoard {
                board: id.clone(),
                patch,
            });
        }))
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
