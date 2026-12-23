//! The issues set aside, each to restore or delete.

use morgan_issues_model::{Card, IssueKey};
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::{ActiveTheme, Sizable, StyledExt};
use morgan_ui::kit::{AnyElement, Context, IntoElement, ParentElement, SharedString, Styled, div};
use morgan_ui::layout::{muted, page};

use crate::Workspace;
use crate::delete_dialog::ask_delete;
use crate::workspace::Screen;

impl Workspace {
    pub(crate) fn render_archived(&self, cx: &mut Context<Self>) -> AnyElement {
        let rows: Vec<_> = self
            .data
            .archived
            .iter()
            .map(|card| self.archived_row(card, cx))
            .collect();
        let empty = rows.is_empty().then(|| muted("Nothing is archived.", cx));
        let heading = div()
            .child(div().text_2xl().font_semibold().child("Archived issues"))
            .child(muted(
                "Off every board and list until you restore them.",
                cx,
            ));
        let list = div().v_flex().children(rows).children(empty);
        page("archived", div().child(heading).child(list))
    }

    fn archived_row(&self, card: &Card, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let key = card.key;
        let board = self.data.boards.iter().find(|board| board.id == card.board);
        let board = board.map_or_else(String::new, |board| board.name.clone());
        div()
            .h_flex()
            .items_center()
            .gap_3()
            .py_2()
            .border_b_1()
            .border_color(cx.theme().border)
            .child(div().w_20().flex_none().child(muted(key.to_string(), cx)))
            .child(title_button(key, card.title.clone(), cx))
            .child(muted(board, cx))
            .child(
                Button::new(SharedString::from(format!("restore-{}", key.0)))
                    .outline()
                    .small()
                    .label("Restore")
                    .on_click(cx.listener(move |this, _, window, cx| {
                        this.file_away(key, false, window, cx);
                    })),
            )
            .child(
                Button::new(SharedString::from(format!("delete-{}", key.0)))
                    .ghost()
                    .small()
                    .text_color(cx.theme().danger)
                    .label("Delete…")
                    .on_click(cx.listener(move |this, _, window, cx| {
                        ask_delete(this, key, window, cx);
                    })),
            )
    }
}

fn title_button(key: IssueKey, title: String, cx: &mut Context<Workspace>) -> impl IntoElement {
    let words = div().w_full().truncate().child(title.clone());
    div().flex_1().min_w_0().child(
        Button::new(SharedString::from(format!("archived-{}", key.0)))
            .ghost()
            .small()
            .w_full()
            .accessibility_label(title)
            .child(words)
            .on_click(cx.listener(move |this, _, window, cx| {
                this.open(Screen::Issue(key), window, cx);
            })),
    )
}
