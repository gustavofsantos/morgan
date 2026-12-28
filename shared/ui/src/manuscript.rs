//! A whole Markdown text, written as it reads: the Kit's block editor, bound to a stored value the
//! way a `field` is, with what a page needs to offer things beside the caret.

use std::ops::Range;

use gpui_kit::{
    AnyElement, App, AppContext, Bounds, Context, Entity, EntityInputHandler, Focusable,
    InteractiveElement, IntoElement, KeyBinding, ParentElement, Pixels, ScrollHandle, SharedString,
    StatefulInteractiveElement, Styled, Subscription, Window, actions, div,
};
use markdown_editor::{BlockEditor, BlockEditorEvent, BlockEditorState};

actions!(morgan_manuscript, [Pick, PickAbove, PickBelow]);

/// The key context of an element around the text while a list is offered beside the caret: Enter
/// and the arrows then belong to the list.
pub const PICKING: &str = "Picking";

/// Marks a place in the text for one look at its Markdown. A private-use character nobody types.
const PLACE: char = '\u{E000}';

pub(crate) fn init(cx: &mut App) {
    markdown_editor::init(cx);
    let context = Some("Picking > BlockEditor");
    cx.bind_keys([
        KeyBinding::new("enter", Pick, context),
        KeyBinding::new("up", PickAbove, context),
        KeyBinding::new("down", PickBelow, context),
    ]);
}

/// What the page is told.
pub enum ManuscriptEvent {
    Typed,
    /// The caret moved without the text changing.
    Moved,
    Left,
    /// A link was followed.
    Followed(SharedString),
}

/// The selected words, and where they are on screen.
pub struct Passage {
    pub text: String,
    pub bounds: Option<Bounds<Pixels>>,
    /// Bytes of the caret's block.
    range: Range<usize>,
}

pub struct Manuscript {
    state: Entity<BlockEditorState>,
    /// The text as the editor writes what is stored: what was typed differs from it.
    baseline: String,
    /// The stored value last shown.
    stored: String,
    scroll: ScrollHandle,
}

impl Manuscript {
    pub fn new(window: &mut Window, cx: &mut App) -> Self {
        let scroll = ScrollHandle::new();
        let state = cx.new(|cx| {
            let mut state = BlockEditorState::new(window, cx);
            state.set_scroll_handle(scroll.clone());
            state
        });
        Self {
            state,
            baseline: String::new(),
            stored: String::new(),
            scroll,
        }
    }

    pub fn subscribe<V: 'static>(
        &self,
        window: &Window,
        cx: &mut Context<V>,
        told: impl Fn(&mut V, ManuscriptEvent, &mut Window, &mut Context<V>) + 'static,
    ) -> Subscription {
        cx.subscribe_in(&self.state, window, move |view, _, event, window, cx| {
            let event = match event {
                BlockEditorEvent::Changed { .. } => ManuscriptEvent::Typed,
                BlockEditorEvent::SelectionChanged => ManuscriptEvent::Moved,
                BlockEditorEvent::Blur => ManuscriptEvent::Left,
                BlockEditorEvent::LinkClicked { url } => ManuscriptEvent::Followed(url.clone()),
                BlockEditorEvent::EditLinkRequested { .. }
                | BlockEditorEvent::LinkHovered { .. }
                | BlockEditorEvent::Focus
                | BlockEditorEvent::SubmitRequested
                | BlockEditorEvent::PasteRequested { .. }
                | _ => return,
            };
            told(view, event, window, cx);
        })
    }

    /// Takes the stored value again. The text changes only when the stored value did, apart from
    /// the space around it, and nothing typed is waiting to be saved.
    pub fn load(&mut self, value: &str, cx: &mut App) {
        if value.trim() != self.stored.trim() && self.edited(cx).is_none() {
            self.reset(value, cx);
        }
    }

    /// Shows the stored value of another thing, dropping what was typed.
    pub fn reset(&mut self, value: &str, cx: &mut App) {
        value.clone_into(&mut self.stored);
        let shown = self.state.update(cx, |state, cx| {
            // A text the editor cannot read leaves the last one, which the baseline then is.
            drop(state.set_source(value, cx));
            state.source()
        });
        self.baseline = shown;
    }

    #[must_use]
    pub fn source(&self, cx: &App) -> String {
        self.state.read(cx).source()
    }

    /// What was typed, when it differs from what is stored.
    #[must_use]
    pub fn edited(&self, cx: &App) -> Option<String> {
        let typed = self.source(cx);
        (typed != self.baseline).then_some(typed)
    }

    /// What was typed and not stored, which from now counts as stored.
    pub fn take(&mut self, cx: &App) -> Option<String> {
        let typed = self.edited(cx)?;
        self.baseline.clone_from(&typed);
        self.stored.clone_from(&typed);
        Some(typed)
    }

    pub fn focus(&self, window: &mut Window, cx: &mut App) {
        self.state.update(cx, |state, cx| state.focus(window, cx));
    }

    /// The text of the caret's block up to the caret.
    #[must_use]
    pub fn before_caret(&self, cx: &App) -> Option<String> {
        self.state.read(cx).caret_prefix().map(str::to_owned)
    }

    /// Where the bytes of the caret's block are on screen.
    pub fn bounds(
        &self,
        range: &Range<usize>,
        window: &mut Window,
        cx: &mut App,
    ) -> Option<Bounds<Pixels>> {
        self.state.update(cx, |state, cx| {
            let text = state.text_for_range(0..usize::MAX, &mut None, window, cx)?;
            let wide = |end| text.get(..end).map(|part| part.encode_utf16().count());
            let range = wide(range.start)?..wide(range.end)?;
            state.bounds_for_range(range, Bounds::default(), window, cx)
        })
    }

    /// Replaces the last `length` bytes before the caret.
    pub fn replace_before_caret(&self, length: usize, with: &str, cx: &mut App) {
        self.state.update(cx, |state, cx| {
            if let Ok(mut range) = state.capture_suffix(length) {
                // Refused only if the text changed since the line above.
                drop(state.replace_captured(&mut range, with, cx));
            }
        });
    }

    /// The selection within the caret's block, if there is one.
    pub fn passage(&self, window: &mut Window, cx: &mut App) -> Option<Passage> {
        let (text, range) = self.state.update(cx, |state, cx| {
            let selected = state.selected_text_range(false, window, cx)?.range;
            let text = state.text_for_range(selected.clone(), &mut None, window, cx)?;
            let before = state.text_for_range(0..selected.start, &mut None, window, cx)?;
            let start = before.len();
            let range = start..start + text.len();
            Some((text, range))
        })?;
        if text.trim().is_empty() {
            return None;
        }
        let bounds = self.bounds(&range, window, cx);
        Some(Passage {
            text,
            bounds,
            range,
        })
    }

    /// The Markdown, and the byte of it where the passage ends. The text is left as it was.
    pub fn split_after(&self, passage: &Passage, cx: &mut App) -> Option<(String, usize)> {
        let end = passage.range.start + passage.text.trim_end().len();
        self.state.update(cx, |state, cx| {
            let mut place = state.capture_leaf_range(end..end).ok()?;
            state
                .replace_captured(&mut place, &PLACE.to_string(), cx)
                .ok()?;
            let mut source = state.source();
            state.undo(cx);
            let at = source.find(PLACE)?;
            source.remove(at);
            Some((source, at))
        })
    }

    /// The text in its own scroll, filling the height it is given. A click below the last line
    /// goes on writing after it.
    pub fn element(&self) -> AnyElement {
        let state = self.state.clone();
        div()
            .id("manuscript-scroll")
            .flex_1()
            .min_h_0()
            .overflow_y_scroll()
            .track_scroll(&self.scroll)
            .on_click(move |_, window, cx| {
                state.update(cx, |state, cx| {
                    if !state.focus_handle(cx).is_focused(window) {
                        // An empty text has no other end than where it starts.
                        state.select_end(cx).ok();
                        state.focus(window, cx);
                    }
                });
            })
            .child(BlockEditor::new(&self.state))
            .into_any_element()
    }
}
