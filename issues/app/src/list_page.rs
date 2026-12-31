//! A page that lists things with a page of their own: the way to make one, then a row for each.

use morgan_ui::icon;
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::{ActiveTheme, Sizable, StyledExt};
use morgan_ui::kit::{
    AnyElement, App, Div, InteractiveElement, IntoElement, ParentElement, SharedString,
    StatefulInteractiveElement, Styled, div, px,
};
use morgan_ui::layout::muted;

/// `nothing` is said when there are no rows.
pub(crate) fn list_page(
    id: &'static str,
    new: Button,
    rows: Vec<AnyElement>,
    nothing: &'static str,
    cx: &App,
) -> AnyElement {
    let empty = rows
        .is_empty()
        .then(|| div().px_4().py_3().child(muted(nothing, cx)));
    div()
        .id(id)
        .v_flex()
        .flex_1()
        .min_h_0()
        .overflow_y_scroll()
        .child(div().h_flex().justify_end().px_3().pb_2().child(new))
        .children(rows)
        .children(empty)
        .into_any_element()
}

/// A row: the sign of its kind, its name, and what more there is to know at the end.
pub(crate) fn thing_row(id: String, sign: &'static str, name: &str, end: Div, cx: &App) -> Button {
    let content = div()
        .h_flex()
        .w_full()
        .items_center()
        .gap_2p5()
        .text_color(cx.theme().foreground)
        .child(icon(sign).small().text_color(cx.theme().muted_foreground))
        .child(div().flex_1().min_w_0().truncate().child(name.to_owned()))
        .child(end.h_flex().flex_none().items_center().gap_3());
    Button::new(SharedString::from(id))
        .ghost()
        .w_full()
        .h_10()
        .px_4()
        .rounded(px(0.))
        .border_b_1()
        .border_color(cx.theme().border)
        .accessibility_label(name.to_owned())
        .child(content)
}
