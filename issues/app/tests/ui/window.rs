//! What a Linux window draws when the system gives it no title bar. macOS draws its own.
#![cfg(target_os = "linux")]

use gpui_kit::test::TestWindowExt;
use gpui_kit::{Decorations, TestAppContext, Tiling};

use crate::support::{App, tracker};

/// As on GNOME: the window frames itself.
fn without_a_title_bar(app: &mut App<'_>) {
    let window = app.cx.update(|window, _| window.window_handle());
    let decorations = Decorations::Client {
        tiling: Tiling::default(),
    };
    app.cx
        .simulate_window_decorations_change(window, decorations);
    app.cx.update(TestWindowExt::render_frame);
    app.settle();
}

#[gpui_kit::test]
fn the_window_has_its_buttons_with_or_without_the_sidebar(cx: &mut TestAppContext) {
    let memory = tracker();
    let mut app = App::open(&memory, cx);
    assert!(!app.shows("window-close"), "the system draws them");
    without_a_title_bar(&mut app);
    for _ in 0..2 {
        assert!(app.shows("window-minimize"));
        assert!(app.shows("window-maximize"));
        assert!(app.shows("window-close"));
        app.click("toggle-sidebar");
    }
}

#[gpui_kit::test]
fn closing_from_the_button_closes_the_window(cx: &mut TestAppContext) {
    let memory = tracker();
    let mut app = App::open(&memory, cx);
    without_a_title_bar(&mut app);
    app.cx.update(|window, cx| window.click("window-close", cx));
    app.cx.run_until_parked();
    assert_eq!(app.cx.windows().len(), 0);
}
