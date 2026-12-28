//! What a page needs to offer things beside the caret: the words around it, the selection, and
//! where both are on screen.

use std::ops::Range;

use gpui_kit::{App, Bounds, Context, Entity, EntityInputHandler, Focusable, Pixels, Window};
use markdown_editor::BlockEditorState;

use super::{Manuscript, Part, Piece, join};

/// Marks a place in the text for one look at its Markdown. A private-use character nobody types.
const PLACE: char = '\u{E000}';

/// The selected words, and where they are on screen.
pub struct Passage {
    pub text: String,
    pub bounds: Option<Bounds<Pixels>>,
    /// Bytes of the caret's block.
    range: Range<usize>,
}

impl Manuscript {
    /// The editor of the prose the caret was last in.
    pub(super) fn editor(&self) -> Option<&Entity<BlockEditorState>> {
        match self.parts.get(self.active) {
            Some(Part::Prose { state, .. }) => Some(state),
            Some(Part::Diagram { .. }) | None => None,
        }
    }

    /// Goes on writing after the last line.
    pub fn focus(&self, window: &mut Window, cx: &mut App) {
        let Some(Part::Prose { state, .. }) = self.parts.last() else {
            return;
        };
        state.update(cx, |state, cx| {
            if !state.focus_handle(cx).is_focused(window) {
                // An empty text has no other end than where it starts.
                state.select_end(cx).ok();
                state.focus(window, cx);
            }
        });
    }

    /// Gives the keyboard back to where the caret was.
    pub fn refocus(&self, window: &mut Window, cx: &mut App) {
        if let Some(state) = self.editor() {
            state.update(cx, |state, cx| state.focus(window, cx));
        }
    }

    /// The text of the caret's block up to the caret.
    #[must_use]
    pub fn before_caret(&self, cx: &App) -> Option<String> {
        self.editor()?.read(cx).caret_prefix().map(str::to_owned)
    }

    /// Where the bytes of the caret's block are on screen.
    pub fn bounds(
        &self,
        range: &Range<usize>,
        window: &mut Window,
        cx: &mut App,
    ) -> Option<Bounds<Pixels>> {
        self.editor()?.update(cx, |state, cx| {
            let text = state.text_for_range(0..usize::MAX, &mut None, window, cx)?;
            let wide = |end| text.get(..end).map(|part| part.encode_utf16().count());
            let range = wide(range.start)?..wide(range.end)?;
            state.bounds_for_range(range, Bounds::default(), window, cx)
        })
    }

    /// Replaces the last `length` bytes before the caret.
    pub fn replace_before_caret(&self, length: usize, with: &str, cx: &mut Context<Self>) {
        let Some(editor) = self.editor() else {
            return;
        };
        editor.update(cx, |state, cx| {
            if let Ok(mut range) = state.capture_suffix(length) {
                // Refused only if the text changed since the line above.
                drop(state.replace_captured(&mut range, with, cx));
            }
        });
    }

    /// The selection within the caret's block, if there is one.
    pub fn passage(&self, window: &mut Window, cx: &mut App) -> Option<Passage> {
        let (text, range) = self.editor()?.update(cx, |state, cx| {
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
    pub fn split_after(
        &self,
        passage: &Passage,
        cx: &mut Context<Self>,
    ) -> Option<(String, usize)> {
        let end = passage.range.start + passage.text.trim_end().len();
        let marked = self.editor()?.update(cx, |state, cx| {
            let mut place = state.capture_leaf_range(end..end).ok()?;
            state
                .replace_captured(&mut place, &PLACE.to_string(), cx)
                .ok()?;
            let source = state.source();
            state.undo(cx);
            Some(source)
        })?;
        let active = self.active;
        let mut source = join(self.parts.iter().enumerate().map(|(index, part)| {
            if index == active {
                Piece::Prose(marked.clone())
            } else {
                Self::piece(part, cx)
            }
        }));
        let at = source.find(PLACE)?;
        source.remove(at);
        Some((source, at))
    }
}
