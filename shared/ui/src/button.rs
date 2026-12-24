//! The four kinds of button. Each is 2rem high with a semibold label; what tells them apart is how
//! much they ask to be pressed. Menus, pickers, tabs, chips, rows and icon buttons are not these.

use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::{ActiveTheme, StyledExt};
use gpui_kit::{App, ElementId, Styled};

/// The one main action of a screen or dialog.
pub fn primary(id: impl Into<ElementId>) -> Button {
    shaped(id).primary()
}

/// Any other action.
pub fn secondary(id: impl Into<ElementId>) -> Button {
    shaped(id).outline()
}

/// An action beside the content it adds to, or the way out of a dialog.
pub fn quiet(id: impl Into<ElementId>, cx: &App) -> Button {
    shaped(id)
        .ghost()
        .px_2p5()
        .text_color(cx.theme().muted_foreground)
}

/// Only to confirm something that cannot be undone.
pub fn danger(id: impl Into<ElementId>) -> Button {
    shaped(id).danger()
}

fn shaped(id: impl Into<ElementId>) -> Button {
    Button::new(id).px_3p5().font_semibold()
}
