//! Dragging a column's miniature onto another puts it in that place.

use morgan_issues_model::{BoardView, ColumnPatch, Write};
use morgan_ui::kit::component::ActiveTheme;
use morgan_ui::kit::component::button::Button;
use morgan_ui::kit::{
    AppContext, Context, InteractiveElement, IntoElement, ParentElement, Render, SharedString,
    StatefulInteractiveElement, Styled, TestSupportExt, Window, div,
};

use crate::settings::SettingsPage;

/// What travels with the pointer.
#[derive(Clone)]
struct DraggedColumn {
    board: String,
    column: String,
    name: SharedString,
}

impl Render for DraggedColumn {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        div()
            .px_3()
            .py_1()
            .rounded(cx.theme().radius)
            .bg(cx.theme().muted)
            .child(self.name.clone())
    }
}

pub(crate) fn draggable_lane(
    lane: Button,
    board: &BoardView,
    at: usize,
    cx: &mut Context<SettingsPage>,
) -> impl IntoElement + use<> {
    let column = board.columns.get(at);
    let dragged = column.map(|column| DraggedColumn {
        board: board.id.clone(),
        column: column.id.clone(),
        name: column.name.clone().into(),
    });
    let id = column.map_or_else(String::new, |column| column.id.clone());
    let shade = cx.theme().border;
    let place = div()
        .id(SharedString::from(format!("place-{id}")))
        .test_support()
        .flex()
        .flex_1()
        .min_w_32()
        .rounded(cx.theme().radius_lg)
        .child(lane)
        .drag_over::<DraggedColumn>(move |style, _, _, _| style.bg(shade))
        .on_drop(cx.listener(move |_, moved: &DraggedColumn, _, cx| {
            cx.emit(Write::EditColumn {
                board: moved.board.clone(),
                column: moved.column.clone(),
                patch: ColumnPatch {
                    position: Some(at),
                    ..ColumnPatch::default()
                },
            });
        }));
    match dragged {
        Some(dragged) => place.on_drag(dragged, |column, _, _, cx| {
            let column = column.clone();
            cx.new(|_| column)
        }),
        None => place,
    }
}
