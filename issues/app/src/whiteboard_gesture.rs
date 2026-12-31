//! What the pointer does on a whiteboard: moving the surface, an item or its corner, drawing an
//! arrow, and placing what the chosen tool makes.

use morgan_issues_model::{ItemKind, ItemPatch, WhiteboardItem, WhiteboardLink, WhiteboardWrite};
use morgan_ui::kit::{Context, MouseButton, MouseDownEvent, MouseMoveEvent, Pixels, Point, Window};

use crate::whiteboard_geometry::{Area, At, link_at, whole};
use crate::whiteboard_page::{Chosen, WhiteboardPage};
use crate::whiteboard_text::Target;

/// Less than this is a click that trembled.
const SLACK: f32 = 3.;
const SIDE_MIN: f32 = 40.;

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
    from: Point<Pixels>,
    pub(crate) to: Point<Pixels>,
}

impl Gesture {
    /// How far the pointer went, once it went further than a tremble.
    fn delta(&self) -> Option<At> {
        let moved = self.to - self.from;
        let (x, y) = (f32::from(moved.x), f32::from(moved.y));
        (x.abs() > SLACK || y.abs() > SLACK).then_some((x, y))
    }
}

impl WhiteboardPage {
    /// An item as it is drawn: where the pointer has it, while it holds it.
    pub(crate) fn area_of(&self, item: &WhiteboardItem) -> Area {
        let mut area = Area::of(item);
        let Some(gesture) = &self.gesture else {
            return area;
        };
        let Some((x, y)) = gesture.delta() else {
            return area;
        };
        let (x, y) = (x / self.zoom, y / self.zoom);
        match &gesture.held {
            Held::Item { id, .. } if *id == item.id => {
                area.x = area.x.saturating_add(whole(x));
                area.y = area.y.saturating_add(whole(y));
            }
            Held::Corner { id } if *id == item.id => {
                let side = |was: u32, by: f32| {
                    let now = whole(by).saturating_add_unsigned(was);
                    now.max(whole(SIDE_MIN)).unsigned_abs()
                };
                area.width = side(area.width, x);
                area.height = side(area.height, y);
            }
            Held::Surface { .. } | Held::Item { .. } | Held::Corner { .. } | Held::Arrow { .. } => {
            }
        }
        area
    }

    pub(crate) fn hold(&mut self, held: Held, at: Point<Pixels>, cx: &mut Context<Self>) {
        self.gesture = Some(Gesture {
            held,
            from: at,
            to: at,
        });
        cx.notify();
    }

    pub(crate) fn surface_down(
        &mut self,
        event: &MouseDownEvent,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let at = self.on_surface(event.position);
        let was_typing = self.editing.is_some();
        self.finish_editing(window, cx);
        self.focus.focus(window, cx);
        if let Some(kind) = self.tool.take() {
            // Or the surface would take the focus back from the text being typed.
            window.prevent_default();
            self.place(kind, at, window, cx);
            return;
        }
        let link = link_at(&self.board, at, |item| self.area_of(item));
        self.chosen = link.map(Chosen::Link);
        if self.chosen.is_none() && !was_typing {
            self.hold(Held::Surface { pan: self.pan }, event.position, cx);
        }
        cx.notify();
    }

    fn place(&mut self, kind: ItemKind, at: At, window: &mut Window, cx: &mut Context<Self>) {
        self.chosen = None;
        self.start_editing(
            Target::New(kind, whole(at.0), whole(at.1), None),
            window,
            cx,
        );
    }

    pub(crate) fn item_down(
        &mut self,
        id: &str,
        event: &MouseDownEvent,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        if self.is_typing_on(id) {
            return;
        }
        self.finish_editing(window, cx);
        self.focus.focus(window, cx);
        let chosen = Some(Chosen::Item(id.to_owned()));
        let was_chosen = self.chosen == chosen;
        self.chosen = chosen;
        let held = Held::Item {
            id: id.to_owned(),
            was_chosen,
        };
        self.hold(held, event.position, cx);
    }

    pub(crate) fn pointer_moved(
        &mut self,
        event: &MouseMoveEvent,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let Some(gesture) = &mut self.gesture else {
            return;
        };
        // The button can be let go where nothing hears it.
        if event.pressed_button != Some(MouseButton::Left) {
            self.release(window, cx);
            return;
        }
        gesture.to = event.position;
        if let (Held::Surface { pan }, Some((x, y))) = (&gesture.held, gesture.delta()) {
            self.pan = (pan.0 + x, pan.1 + y);
        }
        cx.notify();
    }

    /// The end of a gesture: what it changed is written.
    pub(crate) fn release(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(gesture) = &self.gesture else {
            return;
        };
        // Where the held item is drawn now, read while the gesture still holds it.
        let held = match &gesture.held {
            Held::Item { id, .. } | Held::Corner { id } => {
                let mut items = self.board.items.iter();
                items
                    .find(|item| item.id == *id)
                    .map(|item| self.area_of(item))
            }
            Held::Surface { .. } | Held::Arrow { .. } => None,
        };
        let Some(gesture) = self.gesture.take() else {
            return;
        };
        cx.notify();
        let moved = gesture.delta().is_some();
        match &gesture.held {
            Held::Surface { .. } => {}
            Held::Arrow { from } => self.join(from, self.on_surface(gesture.to), cx),
            Held::Item { id, was_chosen } if !moved => {
                // A second click on an item types on it.
                if *was_chosen {
                    self.start_editing(Target::Item(id.clone()), window, cx);
                }
            }
            Held::Item { id, .. } | Held::Corner { id } => {
                if let Some(area) = held {
                    let resized = matches!(gesture.held, Held::Corner { .. });
                    self.keep_area(id, area, resized, cx);
                }
            }
        }
    }

    fn keep_area(&mut self, id: &str, area: Area, resized: bool, cx: &mut Context<Self>) {
        let Some(item) = self.board.items.iter_mut().find(|item| item.id == id) else {
            return;
        };
        if Area::of(item) == area {
            return;
        }
        (item.x, item.y) = (area.x, area.y);
        (item.width, item.height) = (area.width, area.height);
        let patch = ItemPatch {
            at: (!resized).then_some((area.x, area.y)),
            size: resized.then_some((area.width, area.height)),
            ..ItemPatch::default()
        };
        let write = WhiteboardWrite::EditItem {
            whiteboard: self.board.id.clone(),
            item: id.to_owned(),
            patch,
        };
        Self::send(write, cx);
    }

    fn join(&mut self, from: &str, at: At, cx: &mut Context<Self>) {
        let under =
            self.board.items.iter().rev().find(|item| {
                item.kind == ItemKind::Box && item.id != from && Area::of(item).holds(at)
            });
        let Some(to) = under.map(|item| item.id.clone()) else {
            return;
        };
        let link = WhiteboardLink {
            from: from.to_owned(),
            to,
        };
        if self.board.links.contains(&link) {
            return;
        }
        self.board.links.push(link.clone());
        let write = WhiteboardWrite::Connect {
            whiteboard: self.board.id.clone(),
            from: link.from,
            to: link.to,
        };
        Self::send(write, cx);
    }

    pub(crate) fn is_typing_on(&self, id: &str) -> bool {
        self.editing
            .as_ref()
            .is_some_and(|editing| editing.target == Target::Item(id.to_owned()))
    }
}
