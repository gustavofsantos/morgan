//! A whole Markdown text, written as it reads, with its Mermaid diagrams drawn where they are. The
//! Kit's block editor cannot draw inside itself, so the text is kept in pieces: an editor for each
//! run of prose and a diagram between two of them.

mod caret;
mod diagram;
mod pieces;
mod view;

use gpui_kit::{
    App, AppContext, Context, Entity, EventEmitter, KeyBinding, ScrollHandle, SharedString,
    Subscription, Window, actions,
};
use markdown_editor::{BlockEditorEvent, BlockEditorState};

pub use caret::Passage;
use diagram::Diagram;
pub use pieces::{Piece, join, split};

actions!(morgan_manuscript, [Pick, PickAbove, PickBelow]);

/// The key context of an element around the text while a list is offered beside the caret: Enter
/// and the arrows then belong to the list.
pub const PICKING: &str = "Picking";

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
    Left,
    /// A link was followed.
    Followed(SharedString),
}

enum Part {
    Prose {
        state: Entity<BlockEditorState>,
        _told: Subscription,
    },
    Diagram {
        diagram: Entity<Diagram>,
        _told: Subscription,
    },
}

pub struct Manuscript {
    parts: Vec<Part>,
    /// The prose the caret was last in.
    active: usize,
    /// The text as the editors write what is stored: what was typed differs from it.
    baseline: String,
    /// The stored value last shown.
    stored: String,
    scroll: ScrollHandle,
}

impl EventEmitter<ManuscriptEvent> for Manuscript {}

impl Manuscript {
    #[must_use]
    pub fn new(window: &mut Window, cx: &mut Context<Self>) -> Self {
        let mut manuscript = Self {
            parts: Vec::new(),
            active: 0,
            baseline: String::new(),
            stored: String::new(),
            scroll: ScrollHandle::new(),
        };
        manuscript.build("", window, cx);
        manuscript
    }

    /// Takes the stored value again. The text changes only when the stored value did, apart from
    /// the space around it, and nothing typed is waiting to be saved.
    pub fn load(&mut self, value: &str, window: &mut Window, cx: &mut Context<Self>) {
        if value.trim() != self.stored.trim() && self.edited(cx).is_none() {
            self.reset(value, window, cx);
        }
    }

    /// Shows the stored value of another thing, dropping what was typed.
    pub fn reset(&mut self, value: &str, window: &mut Window, cx: &mut Context<Self>) {
        value.clone_into(&mut self.stored);
        self.build(value, window, cx);
        self.baseline = self.source(cx);
    }

    /// The whole Markdown.
    #[must_use]
    pub fn source(&self, cx: &App) -> String {
        join(self.parts.iter().map(|part| Self::piece(part, cx)))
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

    fn piece(part: &Part, cx: &App) -> Piece {
        match part {
            Part::Prose { state, .. } => Piece::Prose(state.read(cx).source()),
            Part::Diagram { diagram, .. } => Piece::Mermaid(diagram.read(cx).code(cx)),
        }
    }

    /// Makes the editors and diagrams of a text.
    fn build(&mut self, value: &str, window: &mut Window, cx: &mut Context<Self>) {
        self.parts = split(value)
            .into_iter()
            .map(|piece| match piece {
                Piece::Prose(text) => self.prose(&text, window, cx),
                Piece::Mermaid(code) => Self::diagram(&code, window, cx),
            })
            .collect();
        self.active = self.parts.len().saturating_sub(1);
        cx.notify();
    }

    fn prose(&self, text: &str, window: &mut Window, cx: &mut Context<Self>) -> Part {
        let scroll = self.scroll.clone();
        let state = cx.new(|cx| {
            let mut state = BlockEditorState::new(window, cx);
            state.set_scroll_handle(scroll);
            // A text the editor cannot read leaves it empty, which the baseline then is.
            drop(state.set_source(text, cx));
            state
        });
        let told = cx.subscribe_in(&state, window, |this, state, event, window, cx| {
            let event = match event {
                BlockEditorEvent::Changed { .. } => Some(ManuscriptEvent::Typed),
                BlockEditorEvent::SelectionChanged => None,
                BlockEditorEvent::Blur => Some(ManuscriptEvent::Left),
                BlockEditorEvent::LinkClicked { url } => {
                    Some(ManuscriptEvent::Followed(url.clone()))
                }
                BlockEditorEvent::Focus => {
                    this.enter(state);
                    None
                }
                BlockEditorEvent::EditLinkRequested { .. }
                | BlockEditorEvent::LinkHovered { .. }
                | BlockEditorEvent::SubmitRequested
                | BlockEditorEvent::PasteRequested { .. }
                | _ => return,
            };
            let left = matches!(event, Some(ManuscriptEvent::Left));
            if let Some(event) = event {
                cx.emit(event);
            }
            this.draw_new_diagrams(left, window, cx);
            // What is offered beside the caret follows it.
            cx.notify();
        });
        Part::Prose { state, _told: told }
    }

    fn diagram(code: &str, window: &mut Window, cx: &mut Context<Self>) -> Part {
        let diagram = cx.new(|cx| Diagram::new(code, window, cx));
        let told = cx.subscribe_in(&diagram, window, |this, _, event, window, cx| {
            match event {
                diagram::DiagramEvent::Typed => cx.emit(ManuscriptEvent::Typed),
                diagram::DiagramEvent::Left => {
                    cx.emit(ManuscriptEvent::Left);
                    this.drop_emptied(window, cx);
                }
            }
            cx.notify();
        });
        Part::Diagram {
            diagram,
            _told: told,
        }
    }

    fn clicked_outside(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.draw_new_diagrams(true, window, cx);
        self.focus(window, cx);
    }

    fn enter(&mut self, state: &Entity<BlockEditorState>) {
        let found = self
            .parts
            .iter()
            .position(|part| matches!(part, Part::Prose { state: other, .. } if other == state));
        self.active = found.unwrap_or(self.active);
    }

    /// A diagram typed into the prose is drawn once the caret is out of its block.
    fn draw_new_diagrams(&mut self, left: bool, window: &mut Window, cx: &mut Context<Self>) {
        let Some(state) = self.editor() else {
            return;
        };
        let state = state.read(cx);
        let inside = state.block_kind_at_caret() == Some(markdown_editor::BlockKind::CodeBlock);
        let drawable = split(&state.source())
            .iter()
            .any(|piece| matches!(piece, Piece::Mermaid(code) if !code.trim().is_empty()));
        if drawable && (left || !inside) {
            self.build(&self.source(cx), window, cx);
        }
    }

    /// A diagram with no code left is gone, and the prose around it is one again.
    fn drop_emptied(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let emptied = self.parts.iter().any(|part| {
            matches!(part, Part::Diagram { diagram, .. } if diagram.read(cx).code(cx).trim().is_empty())
        });
        if emptied {
            self.build(&self.source(cx), window, cx);
        }
    }
}
