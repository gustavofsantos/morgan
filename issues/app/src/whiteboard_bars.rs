//! The floating bars of a whiteboard: the three tools below, and what can be done with the chosen
//! item or arrow above it.

use morgan_issues_model::{ItemColor, ItemKind};
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::{ActiveTheme, Selectable, Sizable, StyledExt};
use morgan_ui::kit::{
    AnyElement, Context, Div, InteractiveElement, IntoElement, MouseButton, ParentElement,
    SharedString, Styled, div, px,
};
use morgan_ui::{icon, paper};

use crate::chrome::tool;
use crate::whiteboard_geometry::{arrow, units};
use crate::whiteboard_item::paper_of;
use crate::whiteboard_page::{Chosen, WhiteboardPage};

/// The room a bar takes above what it is about.
const ABOVE: f32 = 52.;

impl WhiteboardPage {
    pub(crate) fn render_tools(&self, cx: &mut Context<Self>) -> Div {
        let tools = [
            (ItemKind::Text, "wb-tool-text", "Text", "text-t"),
            (ItemKind::Box, "wb-tool-box", "Box", "square"),
            (ItemKind::Note, "wb-tool-note", "Note", "note"),
        ];
        let buttons = tools.map(|(kind, id, name, sign)| {
            Button::new(id)
                .ghost()
                .icon(icon(sign))
                .label(name)
                .selected(self.tool == Some(kind))
                .on_click(cx.listener(move |this, _, _, cx| this.choose_tool(kind, cx)))
        });
        let bar = panel(cx)
            .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
            .children(buttons);
        div()
            .absolute()
            .bottom_4()
            .left_0()
            .right_0()
            .h_flex()
            .justify_center()
            .child(bar)
    }

    pub(crate) fn render_chosen_bar(&self, cx: &mut Context<Self>) -> Option<AnyElement> {
        if self.gesture.is_some() || self.editing.is_some() {
            return None;
        }
        let (x, y, colored) = match self.chosen.as_ref()? {
            Chosen::Item(id) => {
                let item = self.board.items.iter().find(|item| item.id == *id)?;
                let colored = (item.kind != ItemKind::Text).then_some(item.color);
                (units(item.x), units(item.y), colored)
            }
            Chosen::Link(link) => {
                let area = |id: &str| {
                    let item = self.board.items.iter().find(|item| item.id == id);
                    item.map(|item| self.area_of(item))
                };
                let (from, to) = arrow(area(&link.from)?, area(&link.to)?);
                (
                    f32::midpoint(from.0, to.0),
                    f32::midpoint(from.1, to.1),
                    None,
                )
            }
        };
        let at = self.in_view((x, y));
        // On the heap: six buttons side by side are too much for a debug build's stack.
        let swatches: Vec<AnyElement> = colored.map_or_else(Vec::new, |chosen| {
            let all = ItemColor::ALL.into_iter();
            all.map(|color| swatch(color, chosen, cx).into_any_element())
                .collect()
        });
        let remove = tool("wb-delete", "Delete")
            .icon(icon("trash"))
            .on_click(cx.listener(|this, _, window, cx| this.remove_chosen(window, cx)));
        let bar = panel(cx)
            .absolute()
            .left(at.x)
            .top(at.y - px(ABOVE))
            .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
            .children(swatches)
            .child(remove);
        Some(bar.into_any_element())
    }
}

fn swatch(
    color: ItemColor,
    chosen: ItemColor,
    cx: &mut Context<WhiteboardPage>,
) -> impl IntoElement + use<> {
    let (fill, edge) = paper(paper_of(color));
    let id = SharedString::from(format!("wb-color-{}", color.word()));
    let dot = div()
        .size_4()
        .rounded_full()
        .bg(fill)
        .border_2()
        .border_color(edge);
    Button::new(id)
        .ghost()
        .small()
        .selected(color == chosen)
        .accessibility_label(color.word())
        .tooltip(color.word())
        .child(dot)
        .on_click(cx.listener(move |this, _, _, cx| this.paint_chosen(color, cx)))
}

pub(crate) fn panel(cx: &Context<WhiteboardPage>) -> Div {
    div()
        .h_flex()
        .gap_1()
        .p_1()
        .bg(cx.theme().popover)
        .border_1()
        .border_color(cx.theme().border)
        .rounded(cx.theme().radius_lg)
        .shadow_md()
}
