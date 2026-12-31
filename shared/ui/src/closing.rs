//! What an app asks before its window goes. The system's close button and the one drawn here take
//! the same path, so nothing closes without being asked. An app has one window, so one question.

use std::rc::Rc;

use gpui_kit::{App, Global, Window};

type Ask = Rc<dyn Fn(&mut Window, &mut App) -> bool>;

struct Guard(Ask);

impl Global for Guard {}

/// `ask` says whether the window may close.
pub fn before_close(
    window: &Window,
    cx: &mut App,
    ask: impl Fn(&mut Window, &mut App) -> bool + 'static,
) {
    cx.set_global(Guard(Rc::new(ask)));
    window.on_window_should_close(cx, may_close);
}

fn may_close(window: &mut Window, cx: &mut App) -> bool {
    let ask = cx.try_global::<Guard>().map(|guard| Rc::clone(&guard.0));
    ask.is_none_or(|ask| ask(window, cx))
}

/// Closes the window, if it may.
pub fn close_window(window: &mut Window, cx: &mut App) {
    if may_close(window, cx) {
        window.remove_window();
    }
}
