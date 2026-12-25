//! The pieces pages are laid out with.

use gpui_kit::component::input::{Input, InputState};
use gpui_kit::component::tooltip::Tooltip;
use gpui_kit::component::{ActiveTheme, Sizable, StyledExt};
use gpui_kit::{
    AnyElement, App, Div, ElementId, Entity, InteractiveElement, IntoElement, ParentElement,
    SharedString, StatefulInteractiveElement, Styled, div, relative, rems,
};

/// The size of the name at the top of a page or an issue.
pub const TITLE_REMS: f32 = 1.375;

/// A page of settings: one wide column in the middle, which scrolls.
pub fn page(id: impl Into<ElementId>, content: Div) -> AnyElement {
    let column = content.v_flex().w_full().max_w(rems(52.)).gap_6().p_6();
    div()
        .id(id)
        .h_flex()
        .items_start()
        .justify_center()
        .flex_1()
        .min_h_0()
        .overflow_y_scroll()
        .child(column)
        .into_any_element()
}

/// The name of the thing a page is about, typed where it is read.
pub fn title_input(input: &Entity<InputState>) -> Div {
    div().flex_1().min_w_0().mx_neg_3().font_semibold().child(
        Input::new(input)
            .large()
            .appearance(false)
            .text_size(rems(TITLE_REMS))
            // The Kit's line is 1.25 rem whatever the text size, which cuts the tails of a title.
            .line_height(relative(1.4)),
    )
}

/// A field for a path or a command, in the fixed-width font.
pub fn code_input(input: &Entity<InputState>, cx: &App) -> Div {
    div()
        .font_family(cx.theme().mono_font_family.clone())
        .child(Input::new(input))
}

/// A titled part of a page, set off by room above it. The sentence saying what it is for waits
/// behind the title, for whoever points at it.
pub fn section(title: impl Into<SharedString>, about: impl Into<SharedString>) -> Div {
    let (title, about): (SharedString, SharedString) = (title.into(), about.into());
    let heading = div()
        .id(title.clone())
        .font_semibold()
        .child(title)
        .tooltip(move |window, cx| Tooltip::new(about.clone()).build(window, cx));
    div()
        .v_flex()
        .gap_2()
        .pt_4()
        .child(div().h_flex().child(heading))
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

/// Words for something that destroys, where a button would not fit: a menu entry.
pub fn danger(text: impl Into<SharedString>, cx: &App) -> Div {
    div().text_color(cx.theme().danger).child(text.into())
}

/// Secondary text.
pub fn muted(text: impl Into<SharedString>, cx: &App) -> Div {
    div()
        .text_sm()
        .text_color(cx.theme().muted_foreground)
        .child(text.into())
}
