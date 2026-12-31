//! Minimize, maximize and close, for a Linux window that has no title bar from the system. Which
//! ones show, on which side and in what order is the desktop's setting. A window can have a bar
//! over each of two panels, so each side is asked for on its own, which the Kit's title bar cannot.

use crate::closing::close_window;
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::{IconName, Sizable, StyledExt};
use gpui_kit::{
    App, Decorations, InteractiveElement, IntoElement, ParentElement, Styled, Window, WindowButton,
    WindowButtonLayout, div,
};

/// The end of the window a group of buttons sits at.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Side {
    Left,
    Right,
}

/// The buttons the desktop puts on `side`; `None` when there are none to draw there. macOS has its
/// traffic lights, and a window manager that draws a title bar has its own buttons.
pub fn window_buttons(side: Side, window: &Window, cx: &App) -> Option<impl IntoElement + use<>> {
    if !matches!(window.window_decorations(), Decorations::Client { .. }) {
        return None;
    }
    let layout = desktop_layout(cx);
    let wanted = match side {
        Side::Left => layout.left,
        Side::Right => layout.right,
    };
    let can = window.window_controls();
    let buttons: Vec<Button> = wanted
        .into_iter()
        .flatten()
        .filter(|button| match button {
            WindowButton::Minimize => can.minimize,
            WindowButton::Maximize => can.maximize,
            WindowButton::Close => true,
        })
        .map(|button| draw(button, window.is_maximized()))
        .collect();
    let id = match side {
        Side::Left => "window-buttons-left",
        Side::Right => "window-buttons-right",
    };
    (!buttons.is_empty()).then(|| {
        div()
            .id(id)
            .h_flex()
            .flex_none()
            .gap_0p5()
            .children(buttons)
    })
}

#[cfg(target_os = "linux")]
fn desktop_layout(cx: &App) -> WindowButtonLayout {
    let layout = cx.button_layout();
    layout.unwrap_or_else(WindowButtonLayout::linux_default)
}

/// Elsewhere the system draws the window's buttons.
#[cfg(not(target_os = "linux"))]
fn desktop_layout(_: &App) -> WindowButtonLayout {
    WindowButtonLayout {
        left: [None; gpui_kit::MAX_BUTTONS_PER_SIDE],
        right: [None; gpui_kit::MAX_BUTTONS_PER_SIDE],
    }
}

fn draw(button: WindowButton, maximized: bool) -> Button {
    let (id, name, icon, act): (_, _, _, fn(&mut Window, &mut App)) = match button {
        WindowButton::Minimize => (
            "window-minimize",
            "Minimize",
            IconName::WindowMinimize,
            |window, _| window.minimize_window(),
        ),
        WindowButton::Maximize if maximized => (
            "window-maximize",
            "Restore",
            IconName::WindowRestore,
            |window, _| window.zoom_window(),
        ),
        WindowButton::Maximize => (
            "window-maximize",
            "Maximize",
            IconName::WindowMaximize,
            |window, _| window.zoom_window(),
        ),
        WindowButton::Close => ("window-close", "Close", IconName::WindowClose, close_window),
    };
    Button::new(id)
        .ghost()
        .small()
        .icon(icon)
        .accessibility_label(name)
        .on_click(move |_, window, cx| {
            cx.stop_propagation();
            act(window, cx);
        })
}
