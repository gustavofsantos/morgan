//! The sea in motion. It moves only while it is on screen, and a click fires the cannon.

use std::time::Duration;

use morgan_ui::kit::component::ActiveTheme;
use morgan_ui::kit::component::StyledExt;
use morgan_ui::kit::{
    Context, FontFeatures, InteractiveElement, IntoElement, ParentElement, Render,
    StatefulInteractiveElement, Styled, Task, TestSupportExt, Window, div, rems,
};

use crate::sea::sea;

const FRAME: Duration = Duration::from_millis(180);
const TEXT_REMS: f32 = 0.875;
const LINE_REMS: f32 = 1.125;
/// 56 characters of the fixed-width font.
const WIDTH_REMS: f32 = 29.4;

pub(crate) struct SeaScene {
    tick: u32,
    shot: Option<u32>,
    _frames: Task<()>,
}

impl SeaScene {
    pub(crate) fn new(cx: &mut Context<Self>) -> Self {
        let frames = cx.spawn(async move |this, cx| {
            loop {
                cx.background_executor().timer(FRAME).await;
                if this.update(cx, Self::advance).is_err() {
                    break;
                }
            }
        });
        Self {
            tick: 0,
            shot: None,
            _frames: frames,
        }
    }

    fn advance(&mut self, cx: &mut Context<Self>) {
        if !cx.reduce_motion() {
            self.tick = self.tick.wrapping_add(1);
            cx.notify();
        }
    }
}

impl Render for SeaScene {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let rows = sea(self.tick, self.shot).into_iter().map(|row| {
            div()
                .h(rems(LINE_REMS))
                .whitespace_nowrap()
                .child(row)
                .into_any_element()
        });
        div()
            .id("sea")
            .test_support()
            .v_flex()
            .flex_none()
            .w(rems(WIDTH_REMS))
            .overflow_hidden()
            .font_family(cx.theme().mono_font_family.clone())
            // A drawing: `|>` stays two characters, and no row is centred on its own.
            .font_features(FontFeatures::disable_ligatures())
            .text_left()
            .text_size(rems(TEXT_REMS))
            .line_height(rems(LINE_REMS))
            .text_color(cx.theme().muted_foreground)
            .on_click(cx.listener(|this, _, _, cx| {
                // Held still, the ball would hang in the air.
                if !cx.reduce_motion() {
                    this.shot = Some(this.tick);
                    cx.notify();
                }
            }))
            .children(rows)
    }
}
