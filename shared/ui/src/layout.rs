//! The pieces pages are laid out with.

use gpui_kit::component::{ActiveTheme, StyledExt};
use gpui_kit::{App, Div, IntoElement, ParentElement, SharedString, Styled, div};

/// A titled part of a page, set off by a line, with a sentence saying who reads it.
pub fn section(title: impl Into<SharedString>, about: impl Into<SharedString>, cx: &App) -> Div {
    div()
        .v_flex()
        .gap_2()
        .pt_4()
        .border_t_1()
        .border_color(cx.theme().border)
        .child(div().font_semibold().child(title.into()))
        .child(muted(about, cx))
}

/// A label beside its control, on the same columns as its neighbours.
pub fn field_row(label: impl Into<SharedString>, control: impl IntoElement, cx: &App) -> Div {
    div()
        .h_flex()
        .items_center()
        .gap_3()
        .child(
            div()
                .w_48()
                .flex_none()
                .text_color(cx.theme().muted_foreground)
                .child(label.into()),
        )
        .child(div().flex_1().min_w_0().child(control))
}

/// Secondary text.
pub fn muted(text: impl Into<SharedString>, cx: &App) -> Div {
    div()
        .text_sm()
        .text_color(cx.theme().muted_foreground)
        .child(text.into())
}
