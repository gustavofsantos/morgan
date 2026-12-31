//! Typing on a whiteboard: the text of a new item, or of one already there. It is kept on a click
//! elsewhere, on Escape and on leaving the page.

use morgan_issues_model::{ItemDraft, ItemKind, ItemPatch, WhiteboardWrite};
use morgan_ui::kit::component::input::{InputEvent, TextareaState};
use morgan_ui::kit::{AppContext, Context, Entity, Subscription, Window};

use crate::whiteboard_geometry::Area;
use crate::whiteboard_page::{Chosen, WhiteboardPage};

#[derive(Clone, PartialEq)]
pub(crate) enum Target {
    /// Not made yet: a note or a text is only what it says.
    New(ItemKind, i32, i32),
    Item(String),
}

pub(crate) struct Editing {
    pub(crate) target: Target,
    pub(crate) input: Entity<TextareaState>,
    _left: Subscription,
}

impl WhiteboardPage {
    pub(crate) fn start_editing(
        &mut self,
        target: Target,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.finish_editing(window, cx);
        let text = match &target {
            Target::New(..) => String::new(),
            Target::Item(id) => {
                let item = self.board.items.iter().find(|item| item.id == *id);
                item.map_or_else(String::new, |item| item.text.clone())
            }
        };
        let input = cx.new(|cx| {
            TextareaState::new(window, cx)
                .auto_grow(1, 12)
                .default_value(text)
        });
        let left = cx.subscribe_in(&input, window, |this, _, event, window, cx| {
            if matches!(event, InputEvent::Blur) {
                this.finish_editing(window, cx);
            }
        });
        input.update(cx, |input, cx| input.focus(window, cx));
        self.editing = Some(Editing {
            target,
            input,
            _left: left,
        });
        cx.notify();
    }

    /// Keeps what was typed, if anything changed.
    pub(crate) fn finish_editing(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(editing) = self.editing.take() else {
            return;
        };
        let text = editing.input.read(cx).value().trim().to_owned();
        self.focus.focus(window, cx);
        cx.notify();
        let whiteboard = self.board.id.clone();
        match editing.target {
            Target::New(kind, x, y) => {
                if text.is_empty() && kind != ItemKind::Box {
                    return;
                }
                let item = ItemDraft {
                    kind,
                    text,
                    color: None,
                    at: Some((x, y)),
                };
                Self::send(WhiteboardWrite::AddItem { whiteboard, item }, cx);
            }
            Target::Item(id) => {
                let Some(item) = self.board.items.iter_mut().find(|item| item.id == id) else {
                    return;
                };
                // A note or a text is only what it says: emptied, it keeps it, and goes by the bin.
                if item.text == text || (text.is_empty() && item.kind != ItemKind::Box) {
                    return;
                }
                item.text.clone_from(&text);
                let patch = ItemPatch {
                    text: Some(text),
                    ..ItemPatch::default()
                };
                let write = WhiteboardWrite::EditItem {
                    whiteboard,
                    item: id,
                    patch,
                };
                Self::send(write, cx);
            }
        }
    }

    /// The item being typed on, or the one about to be made.
    pub(crate) fn draft_area(&self) -> Option<(ItemKind, Area)> {
        let Target::New(kind, x, y) = self.editing.as_ref()?.target else {
            return None;
        };
        let (width, height) = kind.size();
        Some((
            kind,
            Area {
                x,
                y,
                width,
                height,
            },
        ))
    }

    /// Leaving the page: nothing typed is lost.
    pub(crate) fn save(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.finish_editing(window, cx);
        self.gesture = None;
        self.tool = None;
        self.chosen = None::<Chosen>;
    }
}
