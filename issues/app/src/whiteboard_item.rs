//! One item on a whiteboard: a box, a note or a text, with the handles of the chosen one.

use morgan_issues_model::{ItemColor, ItemKind, WhiteboardItem};
use morgan_ui::kit::component::input::Textarea;
use morgan_ui::kit::component::{ActiveTheme, Sizable, StyledExt};
use morgan_ui::kit::{
    AnyElement, Context, Div, InteractiveElement, IntoElement, MouseButton, MouseDownEvent,
    ParentElement, Rems, SharedString, Styled, TestSupportExt, Window, div, px, relative, rems,
};
use morgan_ui::paper;

use crate::whiteboard_geometry::{Area, length, units};
use crate::whiteboard_gesture::Held;
use crate::whiteboard_page::{Chosen, WhiteboardPage};

/// What GPUI leaves between lines of text unless told, and so what a kept item shows.
const LINE_HEIGHT: f32 = 1.618;
/// The Kit's own padding inside its smallest field.
const INNER: f32 = 4.;
const CARET: f32 = 10.;

/// Where a colour stands among the papers of the theme.
pub(crate) fn paper_of(color: ItemColor) -> usize {
    ItemColor::ALL
        .iter()
        .position(|one| *one == color)
        .unwrap_or_default()
}

impl WhiteboardPage {
    pub(crate) fn render_items(&self, _: &mut Window, cx: &mut Context<Self>) -> Vec<AnyElement> {
        self.board
            .items
            .iter()
            .map(|item| self.render_item(item, cx))
            .collect()
    }

    fn render_item(&self, item: &WhiteboardItem, cx: &mut Context<Self>) -> AnyElement {
        let area = self.area_of(item);
        let chosen = self.chosen == Some(Chosen::Item(item.id.clone()));
        let id = item.id.clone();
        let body = if self.is_typing_on(&item.id) {
            self.typing(item.kind)
        } else {
            div().child(SharedString::from(item.text.clone()))
        };
        let sheet = self
            .sheet(item.kind, item.color, area, cx)
            .id(SharedString::from(format!("wb-item-{id}")))
            .test_support()
            .cursor_grab()
            .on_mouse_down(
                MouseButton::Left,
                cx.listener(move |this, event: &MouseDownEvent, window, cx| {
                    cx.stop_propagation();
                    this.item_down(&id, event, window, cx);
                }),
            )
            .child(match item.kind {
                // A text is as high as what it says.
                ItemKind::Text => div().w_full().child(body),
                ItemKind::Box | ItemKind::Note => {
                    div().w_full().max_h_full().overflow_hidden().child(body)
                }
            })
            .children(chosen.then(|| ring(cx)))
            .children((chosen && item.kind != ItemKind::Text).then(|| corner(&item.id, cx)))
            .children(
                (chosen && item.kind == ItemKind::Box)
                    .then(|| dot(&item.id, length(area.height) * self.zoom, cx)),
            );
        sheet.into_any_element()
    }

    /// The item about to be made, being typed on.
    pub(crate) fn render_draft(&self, cx: &mut Context<Self>) -> Option<AnyElement> {
        let (kind, area) = self.draft_area()?;
        let color = match kind {
            ItemKind::Note => ItemColor::Yellow,
            ItemKind::Box | ItemKind::Text => ItemColor::White,
        };
        let sheet = self
            .sheet(kind, color, area, cx)
            .id("wb-draft")
            .test_support()
            .on_mouse_down(MouseButton::Left, |_, _, cx| cx.stop_propagation())
            .child(self.typing(kind));
        Some(sheet.into_any_element())
    }

    /// The field sets the words as the item will show them: same size, lines and place. A box
    /// centres them only once kept, as the Kit's field of many lines has no alignment.
    fn typing(&self, kind: ItemKind) -> Div {
        let input = self.editing.as_ref().map(|editing| &editing.input);
        let field = input.map(|input| {
            // The smallest field, whose only inner padding is taken back.
            let field = Textarea::new(input)
                .appearance(false)
                .xsmall()
                .p_0()
                .line_height(relative(LINE_HEIGHT));
            field.text_size(self.letters(kind))
        });
        // The field also keeps room for the caret past the end of a line, which words shown do not.
        div().ml(px(-INNER)).mr(px(-INNER - CARET)).children(field)
    }

    /// How large the words of an item are.
    fn letters(&self, kind: ItemKind) -> Rems {
        rems(self.zoom * if kind == ItemKind::Text { 1.125 } else { 0.875 })
    }

    /// The paper of an item, placed where it goes.
    fn sheet(&self, kind: ItemKind, color: ItemColor, area: Area, cx: &Context<Self>) -> Div {
        let (fill, edge) = paper(paper_of(color));
        let at = self.in_view((units(area.x), units(area.y)));
        let sheet = div()
            .absolute()
            .left(at.x)
            .top(at.y)
            .w(px(length(area.width) * self.zoom))
            .text_size(self.letters(kind));
        let sheet = match kind {
            ItemKind::Text => sheet,
            ItemKind::Box | ItemKind::Note => sheet.h(px(length(area.height) * self.zoom)),
        };
        match kind {
            ItemKind::Box => sheet
                .p(rems(0.5 * self.zoom))
                .v_flex()
                .justify_center()
                .text_center()
                .bg(fill)
                .border_2()
                .border_color(edge)
                .rounded(cx.theme().radius_lg),
            ItemKind::Note => sheet
                .p(rems(0.75 * self.zoom))
                .bg(fill)
                .rounded(cx.theme().radius)
                .shadow_md(),
            ItemKind::Text => sheet.p(rems(0.25 * self.zoom)).font_semibold(),
        }
    }
}

/// The outline of the chosen item.
fn ring(cx: &Context<WhiteboardPage>) -> Div {
    div()
        .absolute()
        .left(px(-4.))
        .top(px(-4.))
        .right(px(-4.))
        .bottom(px(-4.))
        .border_2()
        .border_color(cx.theme().ring)
        .rounded(cx.theme().radius_lg)
}

/// The corner that sizes the chosen item.
fn corner(id: &str, cx: &mut Context<WhiteboardPage>) -> impl IntoElement + use<> {
    let id = id.to_owned();
    handle("wb-resize", cx)
        .right(px(-6.))
        .bottom(px(-6.))
        .cursor_nwse_resize()
        .on_mouse_down(
            MouseButton::Left,
            cx.listener(move |this, event: &MouseDownEvent, _, cx| {
                cx.stop_propagation();
                this.hold(Held::Corner { id: id.clone() }, event.position, cx);
            }),
        )
        .test_support()
}

/// The dot an arrow is dragged from, onto another box.
fn dot(id: &str, height: f32, cx: &mut Context<WhiteboardPage>) -> impl IntoElement + use<> {
    let id = id.to_owned();
    handle("wb-connect", cx)
        .right(px(-18.))
        .top(px(height / 2. - 8.))
        .rounded_full()
        .cursor_crosshair()
        .on_mouse_down(
            MouseButton::Left,
            cx.listener(move |this, event: &MouseDownEvent, _, cx| {
                cx.stop_propagation();
                this.hold(Held::Arrow { from: id.clone() }, event.position, cx);
            }),
        )
        .test_support()
}

fn handle(name: &'static str, cx: &Context<WhiteboardPage>) -> morgan_ui::kit::Stateful<Div> {
    let shape = div()
        .absolute()
        .size_3()
        .bg(cx.theme().background)
        .border_2()
        .border_color(cx.theme().ring);
    shape.id(name)
}
