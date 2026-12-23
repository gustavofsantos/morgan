//! A column's title, which folds it into a strip, and the strip, which opens it again.

use morgan_issues_model::{ColumnMark, ColumnView};
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::{ActiveTheme, Sizable, StyledExt};
use morgan_ui::kit::{Context, ParentElement, SharedString, Styled, div};
use morgan_ui::layout::muted;

use crate::Workspace;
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
        .child(div().font_semibold().child(column.name.clone()))
        .child(muted(column.cards.len().to_string(), cx));
    Button::new(SharedString::from(format!("fold-column-{id}")))
        .ghost()
        .small()
        .accessibility_label(format!("Collapse {}", column.name))
        .child(title)
        .on_click(cx.listener(move |this, _, _, cx| this.flip_fold(&id, cx)))
}

/// As narrow as it can be with the name still read across: text cannot be turned on its side.
pub(crate) fn folded_column(column: &ColumnView, cx: &mut Context<Workspace>) -> Button {
    let id = column.id.clone();
    let name = div()
        .w_full()
        .truncate()
        .text_center()
        .font_semibold()
        .child(column.name.clone());
    let head = div()
        .h_flex()
        .gap_2()
        .items_center()
        .child(mark_icon(column.mark))
        .child(muted(column.cards.len().to_string(), cx));
    let strip = div()
        .v_flex()
        .h_full()
        .w_full()
        .items_center()
        .gap_1()
        .pt_2p5()
        .px_1p5()
        .child(head)
        .child(name);
    Button::new(SharedString::from(format!("open-column-{id}")))
        .ghost()
        .w_24()
        .h_full()
        .p_0()
        .flex_none()
        .rounded(cx.theme().radius_lg)
        .bg(cx.theme().muted)
        .accessibility_label(format!("Expand {}", column.name))
        .child(strip)
        .on_click(cx.listener(move |this, _, _, cx| this.flip_fold(&id, cx)))
}
