//! The part of a whiteboard drawn by hand: the dots, the arrows and the one being drawn.

use morgan_ui::kit::component::ActiveTheme;
use morgan_ui::kit::{
    Bounds, Context, Hsla, IntoElement, PathBuilder, Pixels, Point, Styled, Window, canvas, fill,
    point, px, size,
};

use crate::whiteboard_geometry::{At, arrow};
use crate::whiteboard_gesture::Held;
use crate::whiteboard_page::{Chosen, WhiteboardPage};

/// The distance between dots.
const DOTS: f32 = 24.;
const HEAD: f32 = 10.;

struct Line {
    from: Point<Pixels>,
    to: Point<Pixels>,
    color: Hsla,
}

/// Also takes note of where the surface is, which the pointer is measured against.
pub(crate) fn paint(
    page: &WhiteboardPage,
    cx: &mut Context<WhiteboardPage>,
) -> impl IntoElement + use<> {
    let lines = lines(page, cx);
    let (pan, dot) = (page.pan, cx.theme().border);
    // Seen from far the dots would crowd, so every other one stays.
    let apart = if page.zoom < 0.5 { 2. } else { 1. } * DOTS * page.zoom;
    let owner = cx.entity();
    canvas(
        move |bounds, _, cx| {
            owner.update(cx, |page, _| page.bounds = bounds);
        },
        move |bounds, (), window, _| {
            dots(bounds, pan, apart, dot, window);
            for line in &lines {
                draw(bounds.origin, line, window);
            }
        },
    )
    .absolute()
    .size_full()
}

fn lines(page: &WhiteboardPage, cx: &Context<WhiteboardPage>) -> Vec<Line> {
    let area = |id: &str| {
        let item = page.board.items.iter().find(|item| item.id == id);
        item.map(|item| page.area_of(item))
    };
    let (ink, chosen) = (cx.theme().muted_foreground, cx.theme().ring);
    let mut lines: Vec<_> = page
        .board
        .links
        .iter()
        .filter_map(|link| {
            let (from, to) = arrow(area(&link.from)?, area(&link.to)?);
            let picked = page.chosen == Some(Chosen::Link(link.clone()));
            Some(Line {
                from: page.in_view(from),
                to: page.in_view(to),
                color: if picked { chosen } else { ink },
            })
        })
        .collect();
    let drawing = page.gesture.as_ref().and_then(|gesture| {
        let Held::Arrow { from } = &gesture.held else {
            return None;
        };
        let from = area(from)?;
        let to = page.on_surface(gesture.to);
        let start = arrow(from, point_area(to)).0;
        Some(Line {
            from: page.in_view(start),
            to: page.in_view(to),
            color: chosen,
        })
    });
    lines.extend(drawing);
    lines
}

fn point_area(at: At) -> crate::whiteboard_geometry::Area {
    crate::whiteboard_geometry::Area {
        x: crate::whiteboard_geometry::whole(at.0),
        y: crate::whiteboard_geometry::whole(at.1),
        width: 0,
        height: 0,
    }
}

fn dots(bounds: Bounds<Pixels>, pan: At, apart: f32, color: Hsla, window: &mut Window) {
    let (width, height) = (f32::from(bounds.size.width), f32::from(bounds.size.height));
    let mut y = pan.1.rem_euclid(apart);
    while y < height {
        let mut x = pan.0.rem_euclid(apart);
        while x < width {
            let at = bounds.origin + point(px(x), px(y));
            window.paint_quad(fill(Bounds::new(at, size(px(2.), px(2.))), color));
            x += apart;
        }
        y += apart;
    }
}

fn draw(origin: Point<Pixels>, line: &Line, window: &mut Window) {
    let (from, to) = (origin + line.from, origin + line.to);
    let (dx, dy) = (f32::from(to.x - from.x), f32::from(to.y - from.y));
    let long = dx.hypot(dy);
    if long < 1. {
        return;
    }
    let (ux, uy) = (dx / long, dy / long);
    let back = |side: f32| {
        let across = point(px(-uy * side), px(ux * side));
        to - point(px(ux * HEAD), px(uy * HEAD)) + across
    };
    let mut shaft = PathBuilder::stroke(px(1.5));
    shaft.move_to(from);
    shaft.line_to(to - point(px(ux * HEAD / 2.), px(uy * HEAD / 2.)));
    let mut head = PathBuilder::fill();
    head.move_to(to);
    head.line_to(back(HEAD / 2.));
    head.line_to(back(-HEAD / 2.));
    head.line_to(to);
    for path in [shaft, head] {
        // A line too short to build is a line not seen.
        if let Ok(path) = path.build() {
            window.paint_path(path, line.color);
        }
    }
}
