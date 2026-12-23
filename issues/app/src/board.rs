//! The columns side by side. A card is dragged to another column, or moved from its issue page.

use morgan_issues_model::{Card, ColumnView, ProjectSummary, Write};
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::{ActiveTheme, IconName, Sizable, StyledExt};
use morgan_ui::kit::{
    Context, InteractiveElement, IntoElement, ParentElement, SharedString,
    StatefulInteractiveElement, Styled, TestSupportExt, div,
};
use morgan_ui::layout::muted;

use crate::cards::{DraggedCard, board_card, preview};
use crate::column_rules::column_rules;
use crate::{Workspace, dialogs};

impl Workspace {
    pub(crate) fn render_board(&self, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let intake = self
            .data
            .board
            .as_ref()
            .map(|board| board.new_issues_start_in.clone());
        let columns = self.shown_columns();
        let projects = &self.data.projects;
        let columns: Vec<_> = columns
            .iter()
            .map(|column| {
                let starts_here = intake.as_ref() == Some(&column.id);
                render_column(column, projects, starts_here, cx)
            })
            .collect();
        div()
            .id("board")
            .h_flex()
            .items_stretch()
            .flex_1()
            .min_h_0()
            .gap_3()
            .p_3()
            .overflow_x_scroll()
            .children(columns)
    }
}

fn render_column(
    column: &ColumnView,
    projects: &[ProjectSummary],
    starts_here: bool,
    cx: &mut Context<Workspace>,
) -> impl IntoElement + use<> {
    let header = div()
        .h_flex()
        .justify_center()
        .items_center()
        .gap_2()
        .py_1()
        .child(div().font_semibold().child(column.name.clone()))
        .child(muted(column.cards.len().to_string(), cx))
        .child(column_rules(column));
    let cards: Vec<_> = column
        .cards
        .iter()
        .map(|card| draggable(card, projects, cx))
        .collect();
    let add = starts_here.then(|| {
        Button::new("add-issue")
            .ghost()
            .small()
            .w_full()
            .icon(IconName::Plus)
            .label("Add an issue…")
            .on_click(cx.listener(|this, _, window, cx| dialogs::new_issue(this, window, cx)))
    });
    let to = column.id.clone();
    let drop_background = cx.theme().accent;
    div()
        .id(SharedString::from(format!("column-{}", column.id)))
        .test_support()
        .v_flex()
        .flex_1()
        .min_w_48()
        .h_full()
        .gap_2()
        .p_1()
        .rounded(cx.theme().radius_lg)
        .drag_over::<DraggedCard>(move |style, _, _, _| style.bg(drop_background))
        .on_drop(cx.listener(move |this, card: &DraggedCard, window, cx| {
            let write = Write::MoveIssue {
                issue: card.key,
                board: None,
                column: to.clone(),
                comment: None,
            };
            this.write(write, window, cx);
        }))
        .child(header)
        .child(
            div()
                .id(SharedString::from(format!("cards-{}", column.id)))
                .v_flex()
                .flex_1()
                .min_h_0()
                .overflow_y_scroll()
                .gap_2()
                .children(cards)
                .children(add),
        )
}

fn draggable(
    card: &Card,
    projects: &[ProjectSummary],
    cx: &mut Context<Workspace>,
) -> impl IntoElement + use<> {
    let dragged = DraggedCard {
        key: card.key,
        title: card.title.clone().into(),
    };
    div()
        .id(SharedString::from(format!("drag-{}", card.key)))
        .on_drag(dragged, |card, _, _, cx| preview(card, cx))
        .child(board_card(card, projects, cx))
}
