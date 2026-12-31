//! Drawing a whiteboard: its dotted surface and arrows, the items over them and the tools.

use morgan_ui::kit::component::ActiveTheme;
use morgan_ui::kit::{
    Context, InteractiveElement, IntoElement, MouseButton, ParentElement, Render, ScrollEvent,
    Styled, TestSupportExt, Window, div,
};

use crate::whiteboard_page::WhiteboardPage;
use crate::whiteboard_paint::paint;

impl Render for WhiteboardPage {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        div()
            .id("wb-canvas")
            .test_support()
            .relative()
            .flex_1()
            .min_h_0()
            .overflow_hidden()
            // Off-white, so that white boxes stand on it.
            .bg(cx.theme().sidebar)
            .text_color(cx.theme().foreground)
            .track_focus(&self.focus)
            .on_key_down(cx.listener(Self::key))
            .on_mouse_down(MouseButton::Left, cx.listener(Self::surface_down))
            .on_mouse_move(cx.listener(Self::pointer_moved))
            .on_mouse_up(
                MouseButton::Left,
                cx.listener(|this, _, window, cx| this.release(window, cx)),
            )
            .on_mouse_up_out(
                MouseButton::Left,
                cx.listener(|this, _, window, cx| this.release(window, cx)),
            )
            .on_scroll(cx.listener(|this, event: &ScrollEvent, window, cx| {
                let by = event.delta.pixel_delta(window.line_height());
                this.pan.0 += f32::from(by.x);
                this.pan.1 += f32::from(by.y);
                cx.notify();
            }))
            .child(paint(self, cx))
            .children(self.render_items(window, cx))
            .children(self.render_draft(cx))
            .children(self.render_chosen_bar(cx))
            .child(self.render_tools(cx))
    }
}
