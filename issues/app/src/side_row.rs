//! A row of the issue's side panel: a sign and a value, plain until the pointer is over it.

use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::{ActiveTheme, StyledExt};
use morgan_ui::kit::{App, IntoElement, ParentElement, SharedString, Styled, div};

/// The row as a button. Every sign has the same room, so the values line up.
pub(crate) fn side_row(
    id: &'static str,
    sign: impl IntoElement,
    value: impl Into<SharedString>,
    cx: &App,
) -> Button {
    Button::new(id)
        .ghost()
        .w_full()
        .h_8()
        .child(line(sign, value, cx))
}

/// What the row holds, for one that only tells.
pub(crate) fn line(
    sign: impl IntoElement,
    value: impl Into<SharedString>,
    cx: &App,
) -> impl IntoElement {
    let slot = div()
        .size_4()
        .flex_none()
        .h_flex()
        .justify_center()
        .child(sign);
    div()
        .h_flex()
        .w_full()
        .gap_2()
        .text_sm()
        .text_color(cx.theme().muted_foreground)
        .child(slot)
        .child(div().flex_1().min_w_0().truncate().child(value.into()))
}
