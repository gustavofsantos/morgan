//! Where things are on a whiteboard: items as rectangles, the arrows between them and what is under
//! a point. All in the whiteboard's own units, one to a pixel.

use morgan_issues_model::{Whiteboard, WhiteboardItem, WhiteboardLink};

/// How near a point must be to an arrow to be on it.
const NEAR: f32 = 7.;
/// The room between the end of an arrow and the box it joins.
const GAP: f32 = 3.;

pub(crate) type At = (f32, f32);

#[derive(Clone, Copy, PartialEq, Debug)]
pub(crate) struct Area {
    pub(crate) x: i32,
    pub(crate) y: i32,
    pub(crate) width: u32,
    pub(crate) height: u32,
}

impl Area {
    pub(crate) fn of(item: &WhiteboardItem) -> Self {
        Self {
            x: item.x,
            y: item.y,
            width: item.width,
            height: item.height,
        }
    }

    pub(crate) fn holds(self, (x, y): At) -> bool {
        let (left, top) = (units(self.x), units(self.y));
        let (right, bottom) = (left + length(self.width), top + length(self.height));
        x >= left && x <= right && y >= top && y <= bottom
    }

    fn half(self) -> At {
        (length(self.width) / 2., length(self.height) / 2.)
    }

    fn centre(self) -> At {
        let (wide, high) = self.half();
        (units(self.x) + wide, units(self.y) + high)
    }

    /// Where the line from the middle towards `to` leaves the area.
    fn edge(self, to: At) -> At {
        let ((x, y), (wide, high)) = (self.centre(), self.half());
        let (dx, dy) = (to.0 - x, to.1 - y);
        let reach = (wide + GAP) / dx.abs().max(f32::EPSILON);
        let reach = reach.min((high + GAP) / dy.abs().max(f32::EPSILON));
        (x + dx * reach, y + dy * reach)
    }
}

/// The two ends of an arrow, from one box's border to the other's.
pub(crate) fn arrow(from: Area, to: Area) -> (At, At) {
    (from.edge(to.centre()), to.edge(from.centre()))
}

/// The arrow under the point.
pub(crate) fn link_at(
    board: &Whiteboard,
    at: At,
    area: impl Fn(&WhiteboardItem) -> Area,
    zoom: f32,
) -> Option<WhiteboardLink> {
    let end = |id: &str| board.items.iter().find(|item| item.id == id).map(&area);
    let on = |link: &&WhiteboardLink| match (end(&link.from), end(&link.to)) {
        (Some(from), Some(to)) => {
            let (start, stop) = arrow(from, to);
            distance(at, start, stop) <= NEAR / zoom
        }
        _ => false,
    };
    board.links.iter().find(on).cloned()
}

fn distance((x, y): At, (ax, ay): At, (bx, by): At) -> f32 {
    let (dx, dy) = (bx - ax, by - ay);
    let squared = dx.mul_add(dx, dy * dy).max(f32::EPSILON);
    let along = (x - ax).mul_add(dx, (y - ay) * dy) / squared;
    let along = along.clamp(0., 1.);
    (x - ax - along * dx).hypot(y - ay - along * dy)
}

#[expect(
    clippy::cast_precision_loss,
    reason = "positions are within 100000, which an f32 holds exactly"
)]
pub(crate) fn units(value: i32) -> f32 {
    value as f32
}

#[expect(
    clippy::cast_precision_loss,
    reason = "sides are within 4000, which an f32 holds exactly"
)]
pub(crate) fn length(value: u32) -> f32 {
    value as f32
}

/// The nearest whole position.
#[expect(
    clippy::cast_possible_truncation,
    reason = "a float out of range saturates, and the rules keep it within reach anyway"
)]
pub(crate) fn whole(value: f32) -> i32 {
    value.round() as i32
}
