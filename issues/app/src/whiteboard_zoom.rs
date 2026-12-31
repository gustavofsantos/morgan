//! How near the whiteboard is looked at: by the buttons in its corner, the keyboard, a pinch or
//! the wheel with the command key held. What is under the pointer stays under it.

use morgan_ui::icon;
use morgan_ui::kit::component::StyledExt;
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::{
    Context, Div, InteractiveElement, MouseButton, ParentElement, Pixels, Point, ScrollDelta,
    ScrollEvent, Styled, Window, div, point, px,
};

use crate::whiteboard_bars::panel;
use crate::whiteboard_page::WhiteboardPage;

const FARTHEST: f32 = 0.25;
const NEAREST: f32 = 2.;
/// One press of a button or of its key.
const STEP: f32 = 1.25;
/// The wheel's travel that doubles the size.
const TRAVEL: f32 = 240.;

impl WhiteboardPage {
    /// Makes everything `factor` times as large, around a point of the window.
    pub(crate) fn zoom_at(&mut self, factor: f32, at: Point<Pixels>, cx: &mut Context<Self>) {
        let zoom = (self.zoom * factor).clamp(FARTHEST, NEAREST);
        let grown = zoom / self.zoom;
        let inside = at - self.bounds.origin;
        let (x, y) = (f32::from(inside.x), f32::from(inside.y));
        self.pan = (
            (self.pan.0 - x).mul_add(grown, x),
            (self.pan.1 - y).mul_add(grown, y),
        );
        self.zoom = zoom;
        cx.notify();
    }

    fn middle(&self) -> Point<Pixels> {
        let size = self.bounds.size;
        self.bounds.origin + point(size.width * 0.5, size.height * 0.5)
    }

    /// The wheel moves the surface, or with the command key held changes its size.
    pub(crate) fn wheel(
        &mut self,
        event: &ScrollEvent,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let by = match event.delta {
            ScrollDelta::Pixels(by) => by,
            ScrollDelta::Lines(_) => event.delta.pixel_delta(window.line_height()),
        };
        if event.modifiers.secondary(cx) {
            let factor = (f32::from(by.y) / TRAVEL).exp2();
            self.zoom_at(factor, event.position, cx);
            return;
        }
        self.pan.0 += f32::from(by.x);
        self.pan.1 += f32::from(by.y);
        cx.notify();
    }

    /// The keys that change the size, held with the command key.
    pub(crate) fn zoom_key(&mut self, key: &str, cx: &mut Context<Self>) {
        let factor = match key {
            "=" | "+" => STEP,
            "-" => 1. / STEP,
            "0" => 1. / self.zoom,
            _ => return,
        };
        self.zoom_at(factor, self.middle(), cx);
    }

    pub(crate) fn render_zoom(&self, cx: &mut Context<Self>) -> Div {
        let step = |id: &'static str, sign: &'static str, name: &'static str, factor: f32| {
            Button::new(id)
                .ghost()
                .icon(icon(sign))
                .accessibility_label(name)
                .tooltip(name)
                .on_click(cx.listener(move |this, _, _, cx| {
                    this.zoom_at(factor, this.middle(), cx);
                }))
        };
        let out = step("wb-zoom-out", "minus", "Zoom out", 1. / STEP);
        let near = step("wb-zoom-in", "plus", "Zoom in", STEP);
        let reset = Button::new("wb-zoom-reset")
            .ghost()
            .w(px(64.))
            .label(format!("{:.0}%", self.zoom * 100.))
            .tooltip("Reset zoom")
            .on_click(cx.listener(|this, _, _, cx| this.zoom_key("0", cx)));
        let bar = panel(cx)
            .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
            .child(out)
            .child(reset)
            .child(near);
        div().h_flex().absolute().bottom_4().right_4().child(bar)
    }
}
