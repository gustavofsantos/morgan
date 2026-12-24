//! Where a window is and how big, in a form an app can keep between runs.

use gpui_kit::{App, Bounds, Pixels, Window, WindowBounds, point, px, size};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Frame {
    x: f32,
    y: f32,
    width: f32,
    height: f32,
    state: State,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
enum State {
    Windowed,
    Maximized,
    Fullscreen,
}

impl Frame {
    #[must_use]
    pub fn of(window: &Window) -> Self {
        let (state, bounds) = match window.window_bounds() {
            WindowBounds::Windowed(bounds) => (State::Windowed, bounds),
            WindowBounds::Maximized(bounds) => (State::Maximized, bounds),
            WindowBounds::Fullscreen(bounds) => (State::Fullscreen, bounds),
        };
        Self {
            x: bounds.origin.x.into(),
            y: bounds.origin.y.into(),
            width: bounds.size.width.into(),
            height: bounds.size.height.into(),
            state,
        }
    }

    /// How to open a window there. `None` when no screen shows that place any more.
    pub(crate) fn to_open(self, cx: &App) -> Option<WindowBounds> {
        let bounds: Bounds<Pixels> = Bounds::new(
            point(px(self.x), px(self.y)),
            size(px(self.width), px(self.height)),
        );
        let seen = cx
            .displays()
            .iter()
            .any(|display| display.bounds().intersects(&bounds));
        seen.then_some(match self.state {
            State::Windowed => WindowBounds::Windowed(bounds),
            State::Maximized => WindowBounds::Maximized(bounds),
            State::Fullscreen => WindowBounds::Fullscreen(bounds),
        })
    }
}
