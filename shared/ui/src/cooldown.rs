//! A moment before a button that showed up on top of something can act, so a click meant for what
//! was there before, or the second of a double click, does nothing.

use std::time::Duration;

use gpui_kit::component::Disableable;
use gpui_kit::component::button::Button;
use gpui_kit::{App, ElementId, Window};

/// How long the button waits, counted from when it first shows.
pub const COOLDOWN: Duration = Duration::from_millis(600);

/// The button, disabled for its first [`COOLDOWN`] on screen. For one that appears over or in place
/// of something else and changes data: a confirmation, a dialog's action, a toast's Undo. The way
/// out, such as Cancel, never waits. `key` tells it apart from the others drawn beside it.
pub fn cooled(
    button: Button,
    key: impl Into<ElementId>,
    window: &mut Window,
    cx: &mut App,
) -> Button {
    let ready = window.use_keyed_state(key, cx, |_, cx| {
        cx.spawn(async move |ready, cx| {
            cx.background_executor().timer(COOLDOWN).await;
            // The button can be gone before its wait ends.
            drop(ready.update(cx, |ready, cx| {
                *ready = true;
                cx.notify();
            }));
        })
        .detach();
        false
    });
    let waiting = !*ready.read(cx);
    button.disabled(waiting)
}
