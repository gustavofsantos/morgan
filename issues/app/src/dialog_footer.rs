//! The bottom of a dialog: leave it, or go ahead.

use morgan_ui::button::quiet;
use morgan_ui::kit::component::button::Button;
use morgan_ui::kit::component::{ActiveTheme, StyledExt, WindowExt};
use morgan_ui::kit::{App, Div, ParentElement, Styled, div};

pub(crate) fn cancel(id: &'static str, cx: &App) -> Button {
    quiet(id, cx)
        .label("Cancel")
        .on_click(|_, window, cx| window.close_dialog(cx))
}

/// A creating dialog's: a shaded band across the dialog's whole width.
pub(crate) fn footer(create: Button, cx: &App) -> Div {
    div()
        .h_flex()
        .justify_end()
        .gap_2()
        .mx_neg_4()
        .px_4()
        .py_3()
        .border_t_1()
        .border_color(cx.theme().border)
        .bg(cx.theme().sidebar)
        .rounded_b(cx.theme().radius_lg)
        .child(cancel("cancel-create", cx))
        .child(create)
}
