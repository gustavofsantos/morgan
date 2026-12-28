//! The pieces one after the other, in one scroll.

use gpui_kit::component::StyledExt;
use gpui_kit::{
    AnyElement, Context, InteractiveElement, IntoElement, ParentElement, Render,
    StatefulInteractiveElement, Styled, Window, div,
};
use markdown_editor::BlockEditor;

use super::{Manuscript, Part};

impl Render for Manuscript {
    /// The text in its own scroll, filling the height it is given. A click below the last line
    /// draws a diagram just typed there, or goes on writing after the text.
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let parts: Vec<AnyElement> = self
            .parts
            .iter()
            .map(|part| match part {
                Part::Prose { state, .. } => BlockEditor::new(state).into_any_element(),
                // A click on a diagram is the diagram's: it does not move the caret to the end.
                Part::Diagram { diagram, .. } => div()
                    .id(("diagram-part", diagram.entity_id()))
                    .w_full()
                    .on_click(|_, _, cx| cx.stop_propagation())
                    .child(diagram.clone())
                    .into_any_element(),
            })
            .collect();
        div()
            .id("manuscript-scroll")
            .size_full()
            .overflow_y_scroll()
            .track_scroll(&self.scroll)
            .on_click(cx.listener(|this, _, window, cx| this.clicked_outside(window, cx)))
            .child(div().v_flex().w_full().children(parts))
    }
}
