//! The geometry of a diagram, with no store in it: members sit relative to the frame, a new member
//! takes the first free place, and the frame grows (never shrinks) so every member keeps a margin.

/// The width of a member; its height is at least one line and grows to three, then cuts.
pub const MEMBER_W: f64 = 180.0;
pub const MEMBER_H: f64 = 76.0;
/// The frame a new diagram gets.
pub const FRAME_W: f64 = 840.0;
pub const FRAME_H: f64 = 650.0;
/// The least size the frame is ever drawn at.
pub const FRAME_MIN_W: f64 = 320.0;
pub const FRAME_MIN_H: f64 = 200.0;
/// The space a member keeps to the frame's edge; the frame grows to keep it.
pub const MARGIN: f64 = 40.0;
/// How far a new member is put from the member it is linked to.
pub const LINK_DISTANCE: f64 = 220.0;
/// The vertical step of the search for a free place.
const ROW: f64 = 100.0;
/// Members keep this gap between their edges.
const GAP: f64 = 8.0;

/// A member's box, relative to its frame.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

impl Rect {
    /// A member's box at `x`, `y`.
    pub fn member(x: f64, y: f64) -> Self {
        Self {
            x,
            y,
            w: MEMBER_W,
            h: MEMBER_H,
        }
    }

    /// Whether this box and `other` are closer than the gap.
    pub fn crowds(&self, other: &Rect) -> bool {
        self.x < other.x + other.w + GAP
            && other.x < self.x + self.w + GAP
            && self.y < other.y + other.h + GAP
            && other.y < self.y + self.h + GAP
    }
}

/// The first place, from `start` outwards, where a member does not crowd any of `taken`: `start`
/// itself, then steps of [`LINK_DISTANCE`] to the right, below, left and above, and diagonals.
pub fn free_place(start: (f64, f64), taken: &[Rect]) -> (f64, f64) {
    spiral(start)
        .find(|(x, y)| {
            let here = Rect::member(*x, *y);
            !taken.iter().any(|rect| here.crowds(rect))
        })
        .unwrap_or(start)
}

fn spiral(start: (f64, f64)) -> impl Iterator<Item = (f64, f64)> {
    let (x, y) = start;
    std::iter::once(start).chain((1..=30).flat_map(move |k| {
        let (dx, dy) = (LINK_DISTANCE * f64::from(k), ROW * f64::from(k));
        [
            (x + dx, y),
            (x, y + dy),
            (x - dx, y),
            (x, y - dy),
            (x + dx, y + dy),
            (x + dx, y - dy),
            (x - dx, y + dy),
            (x - dx, y - dy),
        ]
    }))
}

/// How a frame changes so that every member keeps [`MARGIN`] to its edges: the members move by
/// `dx`, `dy` inside it, and the frame takes the new size. Growth only.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Fit {
    pub dx: f64,
    pub dy: f64,
    pub w: f64,
    pub h: f64,
}

/// The fit of a frame of `w` × `h` around `members`; `None` without members.
pub fn fit(w: f64, h: f64, members: &[Rect]) -> Option<Fit> {
    if members.is_empty() {
        return None;
    }
    let min_x = members.iter().map(|m| m.x).fold(f64::INFINITY, f64::min);
    let min_y = members.iter().map(|m| m.y).fold(f64::INFINITY, f64::min);
    let right = members
        .iter()
        .map(|m| m.x + m.w)
        .fold(f64::NEG_INFINITY, f64::max);
    let bottom = members
        .iter()
        .map(|m| m.y + m.h)
        .fold(f64::NEG_INFINITY, f64::max);
    let dx = (MARGIN - min_x).max(0.0);
    let dy = (MARGIN - min_y).max(0.0);
    Some(Fit {
        dx,
        dy,
        w: (w + dx).max(right + dx + MARGIN).max(FRAME_MIN_W),
        h: (h + dy).max(bottom + dy + MARGIN).max(FRAME_MIN_H),
    })
}
