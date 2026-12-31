//! Typing on a whiteboard: the text of a new item, or of one already there. It is kept on a click
//! elsewhere, on Escape and on leaving the page.

use morgan_issues_model::{
    ITEM_TEXT_MAX, ItemColor, ItemDraft, ItemKind, ItemPatch, Whiteboard, WhiteboardWrite,
};
use morgan_ui::kit::component::WindowExt;
use morgan_ui::kit::component::input::{InputEvent, TextareaState};
use morgan_ui::kit::component::notification::Notification;
use morgan_ui::kit::{App, AppContext, Context, Entity, Subscription, Window};

use crate::whiteboard_geometry::Area;
use crate::whiteboard_page::{Chosen, WhiteboardPage};

#[derive(Clone, PartialEq)]
pub(crate) enum Target {
    /// Not made yet: a note or a text is only what it says.
    New(ItemKind, i32, i32, Option<ItemColor>),
    Item(String),
}

/// Text sent to be kept, until it is known to be.
pub(crate) struct Sent {
    write: WhiteboardWrite,
    target: Target,
    typed: String,
    /// What the item said before.
    was: Option<String>,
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
        self.edit(target, text, window, cx);
    }

    fn edit(&mut self, target: Target, text: String, window: &mut Window, cx: &mut Context<Self>) {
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

    /// Keeps what was typed, if anything changed. The focus stays where it went: a dialog or a
    /// menu may have taken it.
    pub(crate) fn finish_editing(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let Some(editing) = &self.editing else {
            return;
        };
        let target = editing.target.clone();
        let typed = editing.input.read(cx).value().to_string();
        let was = match &target {
            Target::Item(id) => self.board.items.iter().find(|item| item.id == *id),
            Target::New(..) => None,
        };
        let was = was.map(|item| item.text.clone());
        if let Some(write) = self.take_typed(window, cx) {
            self.sent = Some(Sent {
                write: write.clone(),
                target,
                typed,
                was,
            });
            Self::send(write, cx);
        }
    }

    /// A text that could not be kept goes back to where it was typed.
    pub(crate) fn refused(
        &mut self,
        write: &WhiteboardWrite,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let Some(sent) = self.sent.take_if(|sent| sent.write == *write) else {
            return;
        };
        // Something else is being typed by now.
        if self.editing.is_some() {
            return;
        }
        if let Target::Item(id) = &sent.target
            && let Some(item) = self.board.items.iter_mut().find(|item| item.id == *id)
            && let Some(was) = sent.was
        {
            item.text = was;
        }
        self.edit(sent.target, sent.typed, window, cx);
    }

    /// Ends the typing and gives the write that keeps it, if anything changed.
    pub(crate) fn take_typed(
        &mut self,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Option<WhiteboardWrite> {
        let write = self.typed(cx);
        let editing = self.editing.take()?;
        warn_if_cut(editing.input.read(cx).value().trim(), window, cx);
        if let Some(WhiteboardWrite::EditItem { item, patch, .. }) = &write
            && let Some(item) = self.board.items.iter_mut().find(|one| one.id == *item)
            && let Some(text) = &patch.text
        {
            item.text.clone_from(text);
        }
        cx.notify();
        write
    }

    /// The write that would keep what is being typed, if anything changed.
    pub(crate) fn typed(&self, cx: &App) -> Option<WhiteboardWrite> {
        let editing = self.editing.as_ref()?;
        let value = editing.input.read(cx).value();
        // An item holds only so much: the start of a longer text is kept, rather than all of it
        // being refused and lost.
        let text: String = value.trim().chars().take(ITEM_TEXT_MAX).collect();
        let whiteboard = self.board.id.clone();
        match &editing.target {
            Target::New(kind, x, y, color) => {
                if text.is_empty() && *kind != ItemKind::Box {
                    return None;
                }
                let item = ItemDraft {
                    kind: *kind,
                    text,
                    color: *color,
                    at: Some((*x, *y)),
                };
                Some(WhiteboardWrite::AddItem { whiteboard, item })
            }
            Target::Item(id) => {
                let item = self.board.items.iter().find(|item| item.id == *id)?;
                // A note or a text is only what it says: emptied, it keeps it, and goes by the bin.
                if item.text == text || (text.is_empty() && item.kind != ItemKind::Box) {
                    return None;
                }
                let patch = ItemPatch {
                    text: Some(text),
                    ..ItemPatch::default()
                };
                Some(WhiteboardWrite::EditItem {
                    whiteboard,
                    item: id.clone(),
                    patch,
                })
            }
        }
    }

    /// An item removed by someone else while it is typed on: what was typed is kept, as a new
    /// one in its place.
    pub(crate) fn outlive(&mut self, next: &Whiteboard, cx: &App) {
        let Some(editing) = &mut self.editing else {
            return;
        };
        let Target::Item(id) = &editing.target else {
            return;
        };
        if next.items.iter().any(|item| item.id == *id) {
            return;
        }
        let was = self.board.items.iter().find(|item| item.id == *id);
        match was {
            Some(was) if editing.input.read(cx).value().trim() != was.text => {
                editing.target = Target::New(was.kind, was.x, was.y, Some(was.color));
            }
            _ => self.editing = None,
        }
    }

    /// The item being typed on, or the one about to be made.
    pub(crate) fn draft_area(&self) -> Option<(ItemKind, Area)> {
        let Target::New(kind, x, y, _) = self.editing.as_ref()?.target else {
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

fn warn_if_cut(typed: &str, window: &mut Window, cx: &mut App) {
    if typed.chars().count() > ITEM_TEXT_MAX {
        let note = format!("The text was cut to {ITEM_TEXT_MAX} characters");
        window.push_notification(Notification::warning(note), cx);
    }
}
