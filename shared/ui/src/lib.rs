//! The Morgan look. Apps use this crate for theme, fonts and icons, and reach GPUI only through
//! [`kit`], so the version is pinned in one place.

pub mod actions;
mod assets;
pub mod button;
mod closing;
pub mod cooldown;
pub mod field;
mod fonts;
pub mod frame;
mod icon;
pub mod layout;
mod palette;
mod segmented;
mod theme;
mod when;
mod window;
mod window_buttons;

pub use assets::Assets;
pub use closing::{before_close, close_window};
pub use gpui_kit as kit;
pub use icon::icon;
pub use segmented::segmented;
pub use theme::{Tone, paper, tag_color, tone_color};
pub use when::{label, when};
pub use window::run;
pub use window_buttons::{Side, window_buttons};

/// Sets up GPUI Kit with the Morgan theme and fonts. Call it once, before any window or test.
pub fn init(cx: &mut kit::App) {
    kit::init(cx);
    fonts::load(cx);
    theme::apply(cx);
}
