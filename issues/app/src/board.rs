//! The columns side by side. A card is dragged to another column, or moved from its issue page.

use morgan_issues_model::{Card, ColumnView, Write};
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::{ActiveTheme, IconName, StyledExt};
use morgan_ui::kit::{
    AnyElement, Context, InteractiveElement, IntoElement, ParentElement, SharedString,
    StatefulInteractiveElement, Styled, TestSupportExt, Window, div, prelude::FluentBuilder, rems,
};

use crate::cards::{DraggedCard, board_card, preview};
use crate::column_fold::{column_title, folded_column};
use crate::column_rules::column_rules;
use crate::data::Data;
use crate::empty_board::empty_board;
use crate::{Workspace, dialogs};

/// Every column's width, whatever the window's: the board scrolls sideways.
pub(crate) const COLUMN_REMS: f32 = 13.8;

impl Workspace {
    pub(crate) fn render_board(&self, window: &mut Window, cx: &mut Context<Self>) -> AnyElement {
        let intake = self
            .data
            .board
            .as_ref()
            .map(|board| board.new_issues_start_in.clone());
        // A board nothing was ever filed on shows the sea, instead of bare columns.
        if let Some(board) = &self.data.board
            && board.columns.iter().all(|column| column.cards.is_empty())
        {
            return empty_board(window, cx).into_any_element();
        }
        let columns = self.shown_columns();
        // The folded columns at the end keep their place in sight, however far the others scroll.
        let pinned = columns
            .iter()
            .rposition(|column| !self.folded(column))
            .map_or(0, |at| at + 1);
        let mut scrolling: Vec<_> = columns
            .iter()
            .map(|column| {
                if self.folded(column) {
                    let folded = div().flex_none().child(folded_column(column, cx));
                    return takes_cards(folded, &column.id, cx).into_any_element();
                }
                let foot =
                    (intake.as_ref() == Some(&column.id)).then(|| add_issue(cx).into_any_element());
                render_column(column, foot, &self.data, cx).into_any_element()
            })
            .collect();
        let ending = scrolling.split_off(pinned.min(scrolling.len()));
        let ending = (!ending.is_empty()).then(|| {
            div()
                .h_flex()
                .flex_none()
                .items_stretch()
                .gap_3()
                .p_3()
                .children(ending)
        });
        let scroll = div()
            .id("board")
            .h_flex()
            .items_stretch()
            .min_w_0()
            .gap_3()
            .p_3()
            .when(ending.is_some(), Styled::pr_0)
            .overflow_x_scroll()
            .children(scrolling);
        div()
            .h_flex()
            .items_stretch()
            .flex_1()
            .min_h_0()
            .child(scroll)
            .children(ending)
            .into_any_element()
    }
}

fn render_column(
    column: &ColumnView,
    // What the column new issues start in ends with.
    foot: Option<AnyElement>,
    data: &Data,
    cx: &mut Context<Workspace>,
) -> impl IntoElement + use<> {
    let header = div()
        .h_flex()
        .justify_center()
        .items_center()
        .gap_2()
        .py_1()
        .child(column_title(column, cx))
        .child(column_rules(column, cx));
    let cards: Vec<_> = column
        .cards
        .iter()
        .map(|card| draggable(card, data.waits(card.key), cx))
        .collect();
    let base = div()
        .id(SharedString::from(format!("column-{}", column.id)))
        .test_support()
        .v_flex()
        .flex_none()
        .w(rems(COLUMN_REMS))
        .h_full()
        .gap_2()
        .p_1p5()
        .rounded(cx.theme().radius_lg)
        .bg(cx.theme().muted);
    takes_cards(base, &column.id, cx).child(header).child(
        div()
            .id(SharedString::from(format!("cards-{}", column.id)))
            .v_flex()
            .flex_1()
            .min_h_0()
            .overflow_y_scroll()
            .gap_2()
            .children(cards)
            .children(foot),
    )
}

/// Lets a card be dropped on it, to move the issue to the column.
fn takes_cards<E: InteractiveElement>(place: E, column: &str, cx: &mut Context<Workspace>) -> E {
    let to = column.to_owned();
    // A shade under the column's own, to show where the card would land.
    let shade = cx.theme().border;
    place
        .drag_over::<DraggedCard>(move |style, _, _, _| style.bg(shade))
        .on_drop(cx.listener(move |this, card: &DraggedCard, window, cx| {
            let write = Write::MoveIssue {
                issue: card.key,
                board: None,
                column: to.clone(),
                comment: None,
            };
            this.write(write, window, cx);
        }))
}

/// Where the next card would be.
fn add_issue(cx: &mut Context<Workspace>) -> Button {
    Button::new("add-issue")
        .ghost()
        .w_full()
        .text_color(cx.theme().muted_foreground)
        .icon(IconName::Plus)
        .label("New issue")
        .on_click(cx.listener(|this, _, window, cx| dialogs::new_issue(this, window, cx)))
}

fn draggable(card: &Card, waiting: bool, cx: &mut Context<Workspace>) -> impl IntoElement + use<> {
    let dragged = DraggedCard {
        key: card.key,
        title: card.title.clone().into(),
    };
    div()
        .id(SharedString::from(format!("drag-{}", card.key)))
        .on_drag(dragged, |card, _, _, cx| preview(card, cx))
        .child(board_card(card, waiting, cx))
}
