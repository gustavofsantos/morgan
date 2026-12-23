//! The same columns as groups of rows, each of which folds.

use morgan_issues_model::{ColumnMark, ColumnView};
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::{ActiveTheme, Icon, IconName, Sizable, StyledExt};
use morgan_ui::kit::{
    Context, InteractiveElement, IntoElement, ParentElement, SharedString,
    StatefulInteractiveElement, Styled, div, px, rems,
};
use morgan_ui::layout::muted;

use crate::Workspace;
use crate::cards::list_row;
use crate::column_mark::mark_icon;

impl Workspace {
    pub(crate) fn render_list(&self, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let mut columns = self.shown_columns();
        columns.sort_by_key(|column| rank(column.mark));
        let groups: Vec<_> = columns
            .iter()
            .filter(|column| !column.cards.is_empty())
            .map(|column| self.render_group(column, cx))
            .collect();
        div()
            .id("list")
            .v_flex()
            .flex_1()
            .min_h_0()
            .overflow_y_scroll()
            .children(groups)
    }

    fn render_group(
        &self,
        column: &ColumnView,
        cx: &mut Context<Self>,
    ) -> impl IntoElement + use<> {
        let folded = self.folded(column);
        let id = column.id.clone();
        let chevron = if folded {
            IconName::ChevronRight
        } else {
            IconName::ChevronDown
        };
        let words = div()
            .h_flex()
            .w_full()
            .gap_2p5()
            .items_center()
            .child(Icon::new(chevron).xsmall())
            .child(mark_icon(column.mark))
            .child(div().font_semibold().child(column.name.clone()))
            .child(muted(column.cards.len().to_string(), cx));
        let header = Button::new(SharedString::from(format!("group-{id}")))
            .ghost()
            .w_full()
            .h(rems(2.125))
            .px_4()
            .rounded(px(0.))
            .bg(cx.theme().table_head)
            .accessibility_label(format!("Show or hide {}", column.name))
            .child(words)
            .on_click(cx.listener(move |this, _, _, cx| {
                this.flip_fold(&id, cx);
            }));
        let cards = column.cards.iter().filter(|_| !folded);
        let rows: Vec<_> = cards
            .map(|card| {
                div()
                    .border_b_1()
                    .border_color(cx.theme().muted)
                    .child(list_row(card, &self.data.projects, cx))
            })
            .collect();
        div().v_flex().child(header).children(rows)
    }
}

/// Where a group comes in the list: what waits on the owner first, what is over last.
fn rank(mark: ColumnMark) -> u8 {
    match mark {
        ColumnMark::Waiting => 0,
        ColumnMark::Review => 1,
        ColumnMark::Started => 2,
        ColumnMark::Todo | ColumnMark::Auto => 3,
        ColumnMark::Backlog => 4,
        ColumnMark::Stopped => 5,
        ColumnMark::Done => 6,
    }
}
