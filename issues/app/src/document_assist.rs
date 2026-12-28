//! What the page offers beside the caret while one writes: an issue to mention after `@`, and
//! filing the selected passage as an issue.

use std::ops::Range;

use morgan_issues_model::{Card, IssueKey};
use morgan_ui::button::primary;
use morgan_ui::kit::component::button::{Button, ButtonVariants};
use morgan_ui::kit::component::input::{Enter, MoveDown, MoveUp};
use morgan_ui::kit::component::{ActiveTheme, Selectable, Sizable, StyledExt};
use morgan_ui::kit::{
    AnyElement, Context, InteractiveElement, IntoElement, ParentElement, Pixels, Point,
    SharedString, Styled, Window, anchored, deferred, div, point, px,
};
use morgan_ui::layout::muted;

use crate::column_mark::mark_icon;
use crate::document::DocumentPage;

const OFFERED: usize = 6;
const TITLE_MAX: usize = 120;

/// The `@word` the caret is at the end of: the bytes it takes, and the word.
fn mention_at(text: &str, caret: usize) -> Option<(Range<usize>, String)> {
    let before = text.get(..caret)?;
    let at = before.rfind('@')?;
    let word = before.get(at + 1..)?;
    let inside = before
        .get(..at)?
        .chars()
        .next_back()
        .is_some_and(char::is_alphanumeric);
    (!inside && !word.contains(char::is_whitespace)).then(|| (at..caret, word.to_lowercase()))
}

/// The words a passage gives an issue: its first line, without what marks a list or a heading.
fn title_of(passage: &str) -> String {
    let first = passage.trim().lines().next().unwrap_or_default();
    let marks = |c: char| "-*#>[] ".contains(c);
    first
        .trim_start_matches(marks)
        .chars()
        .take(TITLE_MAX)
        .collect()
}

impl DocumentPage {
    /// The issues offered for the mention being typed, if one is.
    fn offered(&self, cx: &Context<Self>) -> Option<(Range<usize>, Vec<Card>)> {
        if !self.writing {
            return None;
        }
        let input = self.body.input().read(cx);
        let (range, word) = mention_at(&input.value(), input.cursor())?;
        let cards: Vec<Card> = self
            .everything
            .iter()
            .rev()
            .filter(|card| {
                let named = format!("{} {}", card.key, card.title).to_lowercase();
                named.contains(&word)
            })
            .take(OFFERED)
            .cloned()
            .collect();
        (!cards.is_empty()).then_some((range, cards))
    }

    fn mention(&mut self, key: IssueKey, window: &mut Window, cx: &mut Context<Self>) {
        let Some((range, _)) = self.offered(cx) else {
            return;
        };
        self.body.input().clone().update(cx, |input, cx| {
            input.set_selected_range(range, cx);
            input.replace(format!("{key} "), window, cx);
            input.focus(window, cx);
        });
        self.picked = 0;
        cx.notify();
    }

    pub(crate) fn take_mention(&mut self, _: &Enter, window: &mut Window, cx: &mut Context<Self>) {
        let Some((_, cards)) = self.offered(cx) else {
            return;
        };
        let Some(card) = cards.get(self.picked) else {
            return;
        };
        cx.stop_propagation();
        self.mention(card.key, window, cx);
    }

    pub(crate) fn mention_above(&mut self, _: &MoveUp, _: &mut Window, cx: &mut Context<Self>) {
        if self.offered(cx).is_some() {
            cx.stop_propagation();
            self.picked = self.picked.saturating_sub(1);
            cx.notify();
        }
    }

    pub(crate) fn mention_below(&mut self, _: &MoveDown, _: &mut Window, cx: &mut Context<Self>) {
        if let Some((_, cards)) = self.offered(cx) {
            cx.stop_propagation();
            self.picked = (self.picked + 1).min(cards.len().saturating_sub(1));
            cx.notify();
        }
    }

    /// Just below the bytes of the text, when they are on screen.
    fn below(&self, range: &Range<usize>, cx: &Context<Self>) -> Option<Point<Pixels>> {
        let bounds = self.body.input().read(cx).range_to_bounds(range)?;
        Some(point(bounds.left(), bounds.bottom() + px(4.)))
    }

    pub(crate) fn render_mentions(&self, cx: &mut Context<Self>) -> Option<AnyElement> {
        let (range, cards) = self.offered(cx)?;
        let place = self.below(&range, cx)?;
        let picked = self.picked;
        let rows = cards.into_iter().enumerate().map(|(index, card)| {
            let key = card.key;
            let content = div()
                .h_flex()
                .w_full()
                .gap_2()
                .items_center()
                .child(mark_icon(card.mark))
                .child(div().w_16().child(muted(key.to_string(), cx)))
                .child(
                    div()
                        .flex_1()
                        .min_w_0()
                        .truncate()
                        .child(card.title.clone()),
                );
            Button::new(SharedString::from(format!("mention-{}", key.0)))
                .ghost()
                .small()
                .w_full()
                .selected(index == picked)
                .accessibility_label(format!("{key} {}", card.title))
                .child(content)
                .on_click(cx.listener(move |this, _, window, cx| this.mention(key, window, cx)))
        });
        let list = floating(cx).w(px(360.)).v_flex().children(rows);
        Some(anchored_at(place, list.into_any_element()))
    }

    pub(crate) fn render_selection(&self, cx: &mut Context<Self>) -> Option<AnyElement> {
        let input = self.body.input().read(cx);
        let range = input.selected_range();
        let text = input.value();
        let passage = text.get(range.clone())?;
        let title = title_of(passage);
        if title.is_empty() {
            return None;
        }
        let at = range.start + passage.trim_end().len();
        let place = self.below(&range, cx)?;
        let file = primary("issue-from-selection")
            .small()
            .label("Create issue")
            .on_click(cx.listener(move |this, _, _, cx| {
                this.file_passage(title.clone(), at, cx);
            }));
        Some(anchored_at(
            place,
            floating(cx).child(file).into_any_element(),
        ))
    }
}

fn floating(cx: &Context<DocumentPage>) -> morgan_ui::kit::Div {
    div()
        .occlude()
        .p_1()
        .rounded(cx.theme().radius)
        .border_1()
        .border_color(cx.theme().border)
        .bg(cx.theme().popover)
        .shadow_lg()
}

fn anchored_at(place: Point<Pixels>, content: AnyElement) -> AnyElement {
    deferred(anchored().position(place).snap_to_window().child(content)).into_any_element()
}
