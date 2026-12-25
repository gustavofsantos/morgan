//! A column's title, which folds it, and the folded column, which opens it again.

use morgan_issues_model::{ColumnMark, ColumnView};
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::{ActiveTheme, Sizable, StyledExt};
use morgan_ui::kit::{Context, ParentElement, SharedString, Styled, div, rems};
use morgan_ui::layout::muted;

use crate::Workspace;
use crate::board::COLUMN_REMS;
use crate::column_mark::mark_icon;

impl Workspace {
    /// What is over starts folded; the rest starts open.
    pub(crate) fn folded(&self, column: &ColumnView) -> bool {
        let over = matches!(column.mark, ColumnMark::Done | ColumnMark::Stopped);
        over != self.flipped.contains(&column.id)
    }

    /// Folds an open column or a group of the list, and opens a folded one.
    pub(crate) fn flip_fold(&mut self, column: &str, cx: &mut Context<Self>) {
        if !self.flipped.remove(column) {
            self.flipped.insert(column.to_owned());
        }
        cx.notify();
    }
}

pub(crate) fn column_title(column: &ColumnView, cx: &mut Context<Workspace>) -> Button {
    let id = column.id.clone();
    let title = div()
        .h_flex()
        .gap_2()
        .items_center()
        .child(mark_icon(column.mark))
        .child(div().font_semibold().child(column.name.clone()));
    Button::new(SharedString::from(format!("fold-column-{id}")))
        .ghost()
        .small()
        .accessibility_label(format!("Collapse {}", column.name))
        .child(title)
        .on_click(cx.listener(move |this, _, _, cx| this.flip_fold(&id, cx)))
}

/// As wide as an open column, with nothing under its name: columns never differ in size.
pub(crate) fn folded_column(column: &ColumnView, cx: &mut Context<Workspace>) -> Button {
    let id = column.id.clone();
    // Where an open column has its title, so folding moves nothing.
    let head = div()
        .h_flex()
        .h_8()
        .gap_2()
        .items_center()
        .child(mark_icon(column.mark))
        .child(div().font_semibold().text_sm().child(column.name.clone()))
        .child(muted(column.cards.len().to_string(), cx));
    let content = div()
        .v_flex()
        .size_full()
        .items_center()
        .p_1p5()
        .child(head);
    Button::new(SharedString::from(format!("open-column-{id}")))
        .ghost()
        .w(rems(COLUMN_REMS))
        .h_full()
        .p_0()
        .flex_none()
        .rounded(cx.theme().radius_lg)
        .bg(cx.theme().muted)
        .accessibility_label(format!("Expand {}", column.name))
        .child(content)
        .on_click(cx.listener(move |this, _, _, cx| this.flip_fold(&id, cx)))
}
