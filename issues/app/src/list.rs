//! The same columns as groups of rows, each of which folds.

use morgan_issues_model::ColumnView;
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::{ActiveTheme, IconName, StyledExt};
use morgan_ui::kit::{
    Context, InteractiveElement, IntoElement, ParentElement, SharedString,
    StatefulInteractiveElement, Styled, div,
};
use morgan_ui::layout::muted;

use crate::Workspace;
use crate::cards::list_row;

impl Workspace {
    pub(crate) fn render_list(&self, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let columns = self.data.board.iter().flat_map(|board| &board.columns);
        let groups: Vec<_> = columns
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
        let folded = self.collapsed.contains(&column.id);
        let id = column.id.clone();
        let chevron = if folded {
            IconName::ChevronRight
        } else {
            IconName::ChevronDown
        };
        let header = div().px_2().py_1().bg(cx.theme().muted).child(
            Button::new(SharedString::from(format!("group-{id}")))
                .ghost()
                .icon(chevron)
                .accessibility_label(format!("Show or hide {}", column.name))
                .child(div().font_semibold().child(column.name.clone()))
                .child(muted(column.cards.len().to_string(), cx))
                .on_click(cx.listener(move |this, _, _, cx| {
                    if !this.collapsed.remove(&id) {
                        this.collapsed.insert(id.clone());
                    }
                    cx.notify();
                })),
        );
        let cards = column.cards.iter().filter(|_| !folded);
        let rows: Vec<_> = cards
            .map(|card| {
                div()
                    .px_2()
                    .child(list_row(card, &self.data.projects, cx).ghost())
            })
            .collect();
        div().v_flex().child(header).children(rows)
    }
}
