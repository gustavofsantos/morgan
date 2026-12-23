//! The bottom of a creating dialog: leave it, or create.

use morgan_ui::kit::component::button::Button;
use morgan_ui::kit::component::{ActiveTheme, StyledExt, WindowExt};
use morgan_ui::kit::{App, Div, ParentElement, Styled, div};

pub(crate) fn footer(create: Button, cx: &App) -> Div {
    let cancel = Button::new("cancel-create")
        .outline()
        .label("Cancel")
        .on_click(|_, window, cx| window.close_dialog(cx));
    div()
        .h_flex()
        .justify_end()
        .gap_2()
        .pt_3()
        .border_t_1()
        .border_color(cx.theme().border)
        .child(cancel)
        .child(create)
}
