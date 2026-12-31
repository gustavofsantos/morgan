//! One whiteboard: what was read of it, what is chosen, and the changes made to it. It never writes:
//! it emits the change and shows it at once, and the next read confirms it.

use morgan_issues_model::{
    ItemColor, ItemKind, Whiteboard, WhiteboardLink, WhiteboardWrite, Write,
};
use morgan_ui::kit::{
    Bounds, Context, EventEmitter, FocusHandle, KeyDownEvent, Pixels, Point, Window, point, px,
};

use crate::whiteboard_geometry::{At, units};
use crate::whiteboard_gesture::Gesture;
use crate::whiteboard_refused::Sent;
use crate::whiteboard_text::Editing;

/// Where the top left of what is there goes when a whiteboard opens.
const MARGIN: f32 = 80.;

#[derive(Clone, PartialEq)]
pub(crate) enum Chosen {
    Item(String),
    Link(WhiteboardLink),
}

pub(crate) struct WhiteboardPage {
    pub(crate) board: Whiteboard,
    /// What a click on the empty surface makes.
    pub(crate) tool: Option<ItemKind>,
    pub(crate) chosen: Option<Chosen>,
    pub(crate) editing: Option<Editing>,
    /// Texts sent and not yet known to be kept.
    pub(crate) sent: Vec<Sent>,
    pub(crate) gesture: Option<Gesture>,
    /// How far the surface was moved.
    pub(crate) pan: At,
    /// How large it is shown: 1 is one unit to a pixel.
    pub(crate) zoom: f32,
    /// Where the surface is in the window, as last drawn.
    pub(crate) bounds: Bounds<Pixels>,
    pub(crate) focus: FocusHandle,
}

impl EventEmitter<Write> for WhiteboardPage {}

impl WhiteboardPage {
    pub(crate) fn new(cx: &mut Context<Self>) -> Self {
        Self {
            board: Whiteboard::default(),
            tool: None,
            chosen: None,
            editing: None,
            sent: Vec::new(),
            gesture: None,
            pan: (MARGIN, MARGIN),
            zoom: 1.,
            bounds: Bounds::default(),
            focus: cx.focus_handle(),
        }
    }

    pub(crate) fn load(&mut self, board: Whiteboard, cx: &mut Context<Self>) {
        if board.id != self.board.id {
            self.tool = None;
            self.chosen = None;
            self.set_aside(cx);
            self.gesture = None;
            let left = board.items.iter().map(|item| item.x).min();
            let top = board.items.iter().map(|item| item.y).min();
            self.zoom = 1.;
            self.pan = (
                MARGIN - units(left.unwrap_or(0)),
                MARGIN - units(top.unwrap_or(0)),
            );
        }
        self.outlive(&board, cx);
        self.board = board;
        cx.notify();
    }

    /// Makes a change to what is on this whiteboard.
    pub(crate) fn send(write: WhiteboardWrite, cx: &mut Context<Self>) {
        cx.emit(Write::Whiteboard(write));
        cx.notify();
    }

    /// A point of the window, on the whiteboard.
    pub(crate) fn on_surface(&self, at: Point<Pixels>) -> At {
        let inside = at - self.bounds.origin;
        (
            (f32::from(inside.x) - self.pan.0) / self.zoom,
            (f32::from(inside.y) - self.pan.1) / self.zoom,
        )
    }

    /// A point of the whiteboard, within the surface as drawn.
    pub(crate) fn in_view(&self, (x, y): At) -> Point<Pixels> {
        point(
            px(x.mul_add(self.zoom, self.pan.0)),
            px(y.mul_add(self.zoom, self.pan.1)),
        )
    }

    pub(crate) fn choose_tool(&mut self, tool: ItemKind, cx: &mut Context<Self>) {
        self.tool = (self.tool != Some(tool)).then_some(tool);
        self.chosen = None;
        cx.notify();
    }

    pub(crate) fn paint_chosen(&mut self, color: ItemColor, cx: &mut Context<Self>) {
        let Some(Chosen::Item(id)) = &self.chosen else {
            return;
        };
        let Some(item) = self.board.items.iter_mut().find(|item| item.id == *id) else {
            return;
        };
        item.color = color;
        let write = WhiteboardWrite::EditItem {
            whiteboard: self.board.id.clone(),
            item: id.clone(),
            patch: morgan_issues_model::ItemPatch {
                color: Some(color),
                ..Default::default()
            },
        };
        Self::send(write, cx);
    }

    pub(crate) fn key(
        &mut self,
        event: &KeyDownEvent,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let key = event.keystroke.key.as_str();
        if self.editing.is_some() {
            if key == "escape" {
                self.finish_editing(window, cx);
                self.focus.focus(window, cx);
            }
            return;
        }
        if event.keystroke.modifiers.secondary(cx) {
            self.zoom_key(key, cx);
            return;
        }
        match key {
            "delete" | "backspace" => self.remove_chosen(window, cx),
            "escape" => {
                self.tool = None;
                self.chosen = None;
                cx.notify();
            }
            _ => {}
        }
    }
}
