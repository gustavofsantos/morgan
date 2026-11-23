//! Keeping a long transcript inside the model's context window (#72). The stored transcript never
//! shrinks: a [`Compaction`] item marks where requests start sending less, and [`request_view`]
//! reads the markers each time it builds a request.
//!
//! When a request's estimated size passes [`COMPACT_AT_PERCENT`] of the model's window, the run
//! compacts in two steps, each stored as its own marker:
//!
//! 1. **Trim:** large tool results before the cut send a one-line stub instead of their body (the
//!    call stays). Coding transcripts are mostly tool output, so this alone often suffices.
//! 2. **Summarize:** if the request is still over, the session's model summarizes every item
//!    before the cut, and requests send that summary in their place.
//!
//! The cut is the start of a recent turn: the turns after it, up to [`KEEP_RECENT_PERCENT`] of the
//! window (and always the current one), and user messages with attachments are sent verbatim.
//! Markers are stored, so the request prefix stays the same from one request to the next and
//! prompt caching recovers after a compaction.

use std::borrow::Cow;

use serde_json::Value;

use crate::{
    agent::{AssistantItem, Compaction, Item, Prompt, ToolOutcome},
    run::replays,
};

/// A request this large, as a share of the model's window, compacts first.
pub const COMPACT_AT_PERCENT: u64 = 80;
/// How much of the window the verbatim recent turns may take after a compaction.
pub const KEEP_RECENT_PERCENT: u64 = 30;
/// A tool result body longer than this (as JSON) is left out of trimmed requests.
pub const TRIM_ABOVE_CHARS: usize = 400;
/// What an attachment is assumed to cost; its bytes say little about its tokens.
const ATTACHMENT_TOKENS: u64 = 1_500;

/// The instructions of the summarizing request.
pub const SUMMARY_INSTRUCTIONS: &str = "You compact a long working session so it can go on within \
the model's context window. Summarize the conversation so far for the assistant that continues it: \
the person's goals and requests, decisions made, what was done (documents, boards and items \
touched, by name and id), facts and results the work still depends on, open questions and the \
next steps. Keep ids, names, numbers and quoted text exact. Write plain text, no preamble.";

/// The message that asks for the summary, after the items it covers.
pub const SUMMARY_REQUEST: &str =
    "Summarize the conversation above as instructed, so the work can continue from the summary.";

/// How a summary reaches the model, in place of the items it covers.
pub const SUMMARY_PREFIX: &str = "Summary of the earlier part of this session (older messages \
were compacted to fit the context window):\n\n";

/// A rough token count: four characters a token, a fixed cost per attachment.
pub fn estimate(item: &Item) -> u64 {
    let chars = match item {
        Item::User(prompt) => {
            return tokens(prompt.text.len()) + ATTACHMENT_TOKENS * prompt.attachments.len() as u64;
        }
        Item::Assistant(AssistantItem::Text { text, .. }) | Item::Notice(text) => text.len(),
        Item::Assistant(AssistantItem::Reasoning(reasoning)) => {
            reasoning.summary.as_ref().map_or(0, String::len)
                + reasoning
                    .replay
                    .as_ref()
                    .map_or(0, |replay| replay.bytes.len())
        }
        Item::Assistant(AssistantItem::ToolCall(call)) => {
            call.name.len() + json_len(&call.arguments)
        }
        Item::ToolResult { outcome, .. } => outcome_len(outcome),
        Item::Compaction(compaction) => compaction.summary.as_ref().map_or(0, String::len),
    };
    tokens(chars)
}

fn tokens(count: usize) -> u64 {
    (count as u64).div_ceil(4)
}

/// The estimated size of what a request sends.
pub fn estimate_all<'a>(items: impl IntoIterator<Item = &'a Item>) -> u64 {
    items.into_iter().map(estimate).sum()
}

fn json_len(value: &Value) -> usize {
    match value {
        Value::String(text) => text.len(),
        other => serde_json::to_string(other).map_or(0, |json| json.len()),
    }
}

fn outcome_len(outcome: &ToolOutcome) -> usize {
    match outcome {
        ToolOutcome::Success(value) => json_len(value),
        ToolOutcome::Error(error) => error.len(),
    }
}

/// What the transcript's markers say: the latest summary, and how far tool output is trimmed.
#[derive(Default)]
struct Marks<'h> {
    summary: Option<(usize, &'h str)>,
    trimmed_through: usize,
}

fn marks(history: &[Item]) -> Marks<'_> {
    let mut marks = Marks::default();
    for item in history {
        let Item::Compaction(Compaction { through, summary }) = item else {
            continue;
        };
        marks.trimmed_through = marks.trimmed_through.max(*through);
        if let Some(summary) = summary
            && marks.summary.is_none_or(|(at, _)| *through >= at)
        {
            marks.summary = Some((*through, summary));
        }
    }
    marks
}

/// What a request sends: the replayable items, with what the markers compacted shortened. A
/// transcript with no marker sends what [`crate::run::replayable`] keeps, unchanged.
pub fn request_view<'h>(history: &'h [Item], connection_id: &str) -> Vec<Cow<'h, Item>> {
    let marks = marks(history);
    let summarized = marks.summary.map_or(0, |(through, _)| through);
    let mut view: Vec<Cow<'h, Item>> = Vec::new();
    if let Some((_, summary)) = marks.summary {
        view.push(Cow::Owned(Item::User(Prompt {
            text: format!("{SUMMARY_PREFIX}{summary}"),
            attachments: Vec::new(),
        })));
    }
    // A message with attachments stays, even inside a summary: the summary cannot carry them.
    view.extend(
        history[..summarized]
            .iter()
            .filter(|item| matches!(item, Item::User(prompt) if !prompt.attachments.is_empty()))
            .map(Cow::Borrowed),
    );
    view.extend(
        (summarized..history.len())
            .filter(|&index| replays(history, index, connection_id))
            .map(|index| match index < marks.trimmed_through {
                true => trimmed(&history[index]),
                false => Cow::Borrowed(&history[index]),
            }),
    );
    view
}

/// A tool result with its large body left out; anything else as it is.
fn trimmed(item: &Item) -> Cow<'_, Item> {
    match item {
        Item::ToolResult {
            call_id,
            outcome: ToolOutcome::Success(value),
        } if json_len(value) > TRIM_ABOVE_CHARS => Cow::Owned(Item::ToolResult {
            call_id: call_id.clone(),
            outcome: ToolOutcome::Success(Value::String(format!(
                "[Output left out to save context: {} characters. Call the tool again if you \
                 need it.]",
                json_len(value)
            ))),
        }),
        other => Cow::Borrowed(other),
    }
}

/// Where a compaction cuts: the earliest turn start whose turns, to the end, fit in
/// [`KEEP_RECENT_PERCENT`] of `window`. When no earlier turn fits, or every turn seems to fit (the
/// model reported more than the items show), the start of the current turn. `None` when there is
/// nothing before the current turn to compact.
pub fn cut(history: &[Item], window: u64) -> Option<usize> {
    let keep = window * KEEP_RECENT_PERCENT / 100;
    let current = history
        .iter()
        .rposition(|item| matches!(item, Item::User(_)))?;
    let mut kept = 0;
    let mut cut = current;
    for (index, item) in history.iter().enumerate().rev() {
        kept += estimate(item);
        if index >= current || !matches!(item, Item::User(_)) {
            continue;
        }
        if kept > keep {
            break;
        }
        cut = index;
    }
    let cut = if cut == 0 { current } else { cut };
    (cut > 0).then_some(cut)
}

/// What compacting at `cut` can still do, given the markers already stored.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Steps {
    /// Large tool results before the cut are not trimmed yet.
    pub trim: bool,
    /// Items before the cut are not covered by a summary yet.
    pub summarize: bool,
}

pub fn steps(history: &[Item], cut: usize) -> Steps {
    let marks = marks(history);
    let summarized = marks.summary.map_or(0, |(through, _)| through);
    let trim = cut > marks.trimmed_through
        && history[marks.trimmed_through.max(summarized)..cut]
            .iter()
            .any(|item| matches!(trimmed(item), Cow::Owned(_)));
    Steps {
        trim,
        summarize: cut > summarized,
    }
}

/// What the summarizing request sends: the items before `cut` as requests see them now, then
/// [`SUMMARY_REQUEST`].
pub fn summary_request(history: &[Item], cut: usize, connection_id: &str) -> Vec<Item> {
    let mut items: Vec<Item> = request_view(&history[..cut], connection_id)
        .into_iter()
        .map(Cow::into_owned)
        .collect();
    items.push(Item::User(Prompt {
        text: SUMMARY_REQUEST.to_owned(),
        attachments: Vec::new(),
    }));
    items
}
