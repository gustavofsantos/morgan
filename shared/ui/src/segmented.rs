//! A choice of one among a few, side by side in one track with the chosen one raised.

use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::{ActiveTheme, Sizable, StyledExt};
use gpui_kit::{App, Div, ParentElement, Styled, div};

/// The track holding the choices. Each button comes with whether it is the chosen one.
pub fn segmented(choices: impl IntoIterator<Item = (Button, bool)>, cx: &App) -> Div {
    let buttons = choices.into_iter().map(|(button, chosen)| {
        let button = button.ghost().xsmall().h_6().px_3();
        if chosen {
            button.bg(cx.theme().background).shadow_sm()
        } else {
            button
        }
    });
    div()
        .h_flex()
        .p_0p5()
        .gap_0p5()
        .rounded(cx.theme().radius)
        .bg(cx.theme().border)
        .children(buttons)
}
