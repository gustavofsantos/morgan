//! What the pointer holds on a whiteboard, from where and to where.

use morgan_ui::kit::{Pixels, Point};

use crate::whiteboard_geometry::At;

/// Less than this is a click that trembled.
const SLACK: f32 = 3.;

#[derive(Clone)]
pub(crate) enum Held {
    Surface { pan: At },
    Item { id: String, was_chosen: bool },
    Corner { id: String },
    Arrow { from: String },
}

pub(crate) struct Gesture {
    pub(crate) held: Held,
    /// Where the pointer went down, and where it is now, in the window.
    pub(crate) from: Point<Pixels>,
    pub(crate) to: Point<Pixels>,
}

impl Gesture {
    /// How far the pointer went, once it went further than a tremble.
    pub(crate) fn delta(&self) -> Option<At> {
        let moved = self.to - self.from;
        let (x, y) = (f32::from(moved.x), f32::from(moved.y));
        (x.abs() > SLACK || y.abs() > SLACK).then_some((x, y))
    }
}

impl Gesture {
    /// The surface was moved by something else while held: it goes on from where it is now.
    pub(crate) fn rebase(&mut self, now: At) {
        if matches!(self.held, Held::Surface { .. }) {
            self.held = Held::Surface { pan: now };
            self.from = self.to;
        }
    }
}
