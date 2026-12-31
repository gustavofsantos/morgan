//! How near the whiteboard is looked at: by the buttons in its corner, the keyboard, a pinch or
//! the wheel with the command key held. What is under the pointer stays under it.

use morgan_ui::icon;
use morgan_ui::kit::component::StyledExt;
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::{
    Context, Div, InteractiveElement, MouseButton, ParentElement, Pixels, Point, ScrollEvent,
    Styled, Window, div, point, px,
};

use crate::whiteboard_bars::panel;
use crate::whiteboard_page::WhiteboardPage;

const FARTHEST: f32 = 0.25;
const NEAREST: f32 = 2.;
/// Where the buttons and their keys stop, so that 100% is always on the way.
const STEPS: [f32; 9] = [FARTHEST, 0.33, 0.5, 0.67, 0.8, 1., 1.25, 1.5, NEAREST];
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
        let pan = self.pan;
        if let Some(gesture) = &mut self.gesture {
            gesture.rebase(pan);
        }
        cx.notify();
    }

    /// One step nearer, or farther.
    fn step(&mut self, nearer: bool, cx: &mut Context<Self>) {
        let now = self.zoom;
        let next = if nearer {
            STEPS.into_iter().find(|step| *step > now * 1.001)
        } else {
            STEPS.into_iter().rev().find(|step| *step < now / 1.001)
        };
        if let Some(next) = next {
            self.zoom_at(next / now, self.middle(), cx);
        }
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
        let by = event.delta.pixel_delta(window.line_height());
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
        match key {
            "=" | "+" => self.step(true, cx),
            "-" => self.step(false, cx),
            "0" => self.zoom_at(1. / self.zoom, self.middle(), cx),
            _ => {}
        }
    }

    pub(crate) fn render_zoom(&self, cx: &mut Context<Self>) -> Div {
        let step = |id: &'static str, sign: &'static str, name: &'static str, nearer: bool| {
            Button::new(id)
                .ghost()
                .icon(icon(sign))
                .accessibility_label(name)
                .tooltip(name)
                .on_click(cx.listener(move |this, _, _, cx| this.step(nearer, cx)))
        };
        let out = step("wb-zoom-out", "minus", "Zoom out", false);
        let near = step("wb-zoom-in", "plus", "Zoom in", true);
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
