//! The bottom of a dialog: leave it, or go ahead.

use morgan_ui::button::quiet;
use morgan_ui::kit::component::button::Button;
use morgan_ui::kit::component::input::InputState;
use morgan_ui::kit::component::{StyledExt, WindowExt};
use morgan_ui::kit::{App, Div, Entity, ParentElement, Styled, div};
use morgan_ui::layout::title_input;

pub(crate) fn cancel(id: &'static str, cx: &App) -> Button {
    quiet(id, cx)
        .label("Cancel")
        .on_click(|_, window, cx| window.close_dialog(cx))
}

/// A creating dialog's, at its end.
pub(crate) fn footer(create: Button, cx: &App) -> Div {
    div()
        .h_flex()
        .justify_end()
        .gap_2()
        .py_3()
        .child(cancel("cancel-create", cx))
        .child(create)
}

/// A dialog that asks for a name, typed as the title of what it names.
pub(crate) fn name_form(name: &Entity<InputState>, keep: Button, cx: &App) -> Div {
    div()
        .v_flex()
        .gap_3()
        .child(div().pr_6().child(title_input(name)))
        .child(footer(keep, cx))
}

/// A confirmation's end: leave it, under `id`, or go ahead.
pub(crate) fn confirm_row(id: &'static str, go: Button, cx: &App) -> Div {
    div()
        .h_flex()
        .justify_end()
        .gap_2()
        .pt_3()
        .child(cancel(id, cx))
        .child(go)
}
