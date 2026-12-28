//! One Mermaid diagram: drawn, or with its code open above the drawing. A code that does not draw
//! stays open, with the reason.

use std::sync::Arc;

use gpui_kit::component::input::{InputEvent, Textarea, TextareaState};
use gpui_kit::component::{ActiveTheme, StyledExt};
use gpui_kit::{
    AppContext, Context, Entity, EventEmitter, Image, ImageFormat, InteractiveElement, IntoElement,
    ParentElement, Render, Styled, Subscription, TestSupportExt, Window, div, img,
};
use mermaid_rs_renderer::{RenderOptions, render_strict};

use crate::button::quiet;
use crate::palette;

/// The words a diagram starts with. The renderer draws anything else as a flowchart, so a mistake
/// in the first line would pass in silence.
const KINDS: [&str; 22] = [
    "C4",
    "architecture",
    "block",
    "classDiagram",
    "erDiagram",
    "flowchart",
    "gantt",
    "gitGraph",
    "graph",
    "journey",
    "kanban",
    "mindmap",
    "packet",
    "pie",
    "quadrantChart",
    "radar",
    "requirementDiagram",
    "sankey",
    "sequenceDiagram",
    "stateDiagram",
    "timeline",
    "xychart",
];

pub(crate) enum DiagramEvent {
    Typed,
    Left,
}

pub(crate) struct Diagram {
    code: Entity<TextareaState>,
    editing: bool,
    /// The drawing of the code `drawn` holds, or why there is none.
    picture: Result<Arc<Image>, String>,
    drawn: String,
    _typed: Subscription,
}

impl EventEmitter<DiagramEvent> for Diagram {}

impl Diagram {
    pub(crate) fn new(code: &str, window: &mut Window, cx: &mut Context<Self>) -> Self {
        let text = code.to_owned();
        let code = cx.new(|cx| {
            let mut state = TextareaState::new(window, cx).auto_grow(2, 30);
            state.set_value(text.clone(), window, cx);
            state
        });
        let typed = cx.subscribe_in(&code, window, |this, _, event, _, cx| match event {
            InputEvent::Change => {
                this.draw(cx);
                cx.emit(DiagramEvent::Typed);
            }
            InputEvent::Blur => {
                this.editing = false;
                cx.emit(DiagramEvent::Left);
                cx.notify();
            }
            InputEvent::Focus | InputEvent::PressEnter { .. } => {}
        });
        let mut diagram = Self {
            code,
            editing: false,
            picture: Err(String::new()),
            drawn: String::new(),
            _typed: typed,
        };
        diagram.draw(cx);
        diagram
    }

    pub(crate) fn code(&self, cx: &gpui_kit::App) -> String {
        self.code.read(cx).value().to_string()
    }

    fn draw(&mut self, cx: &mut Context<Self>) {
        let code = self.code(cx);
        if code != self.drawn || self.drawn.is_empty() {
            self.picture = picture(&code);
            self.drawn = code;
        }
        cx.notify();
    }

    fn open(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.editing = true;
        self.code.update(cx, |code, cx| code.focus(window, cx));
        cx.notify();
    }
}

/// The drawing, in the Morgan colours.
fn picture(code: &str) -> Result<Arc<Image>, String> {
    let hex = |color: u32| format!("#{color:06x}");
    let mut options = RenderOptions::modern();
    let theme = &mut options.theme;
    theme.background = hex(palette::BACKGROUND);
    theme.primary_color = hex(palette::SURFACE);
    theme.primary_text_color = hex(palette::FG);
    theme.text_color = hex(palette::FG);
    theme.primary_border_color = hex(palette::FG_MUTED);
    theme.line_color = hex(palette::FG_MUTED);
    theme.edge_label_background = hex(palette::BACKGROUND);
    theme.secondary_color = hex(palette::SURFACE_SUBTLE);
    theme.tertiary_color = hex(palette::BACKGROUND);
    let word = first_word(code);
    if !KINDS.iter().any(|kind| word.starts_with(kind)) {
        return Err(format!("\"{word}\" is not a kind of diagram"));
    }
    let drawn = std::panic::catch_unwind(move || render_strict(code, options));
    match drawn {
        Ok(Ok(svg)) => Ok(Arc::new(Image::from_bytes(
            ImageFormat::Svg,
            svg.into_bytes(),
        ))),
        Ok(Err(error)) => Err(error.to_string()),
        Err(_) => Err("This diagram cannot be drawn".to_owned()),
    }
}

/// The first word of the code, past comments, directives and front matter.
fn first_word(code: &str) -> &str {
    let mut fenced = false;
    code.lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.starts_with("%%"))
        .find(|line| {
            let fence = *line == "---";
            fenced ^= fence;
            !fenced && !fence
        })
        .and_then(|line| line.split_whitespace().next())
        .unwrap_or_default()
}

impl Render for Diagram {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let failed = self
            .picture
            .as_ref()
            .err()
            .filter(|_| !self.drawn.is_empty());
        let open = self.editing || failed.is_some();
        let block = div().v_flex().w_full().gap_2().py_2();
        let block = if open {
            block.child(
                div()
                    .id("diagram-code")
                    .test_support()
                    .font_family(cx.theme().mono_font_family.clone())
                    .child(Textarea::new(&self.code)),
            )
        } else {
            block
        };
        let block = match &self.picture {
            Ok(picture) => block.child(
                div()
                    .id("diagram")
                    .test_support()
                    .h_flex()
                    .justify_center()
                    .w_full()
                    .child(img(Arc::clone(picture)).max_w_full()),
            ),
            Err(reason) => block.child(
                div()
                    .id("diagram-error")
                    .test_support()
                    .text_color(cx.theme().muted_foreground)
                    .child(reason.clone()),
            ),
        };
        let edit = (!open).then(|| {
            div().h_flex().justify_end().child(
                quiet("edit-diagram", cx)
                    .label("Edit diagram")
                    .on_click(cx.listener(|this, _, window, cx| this.open(window, cx))),
            )
        });
        block.children(edit)
    }
}
