//! Board text (#157): a `text` record holds rich text as one JSON field, `blocks`, as spike #139
//! recommends (last writer wins on the whole value, so undo and Revert turn are exact). The UI
//! mirrors these rules in `ui/src/board/text/blocks.ts`; add a mark or block type to both.
//!
//! `blocks` is a list of blocks, each `{ "type", "runs", "checked"? }`:
//! - `type`: `paragraph`, `bullet`, `ordered` or `check` (`checked` only on `check`).
//! - `runs`: `[{ "text", "marks"? }]`; `marks` is a list of `bold`, `italic`, `strike`, `code`,
//!   `{ "link": <url> }` and `{ "color": <palette name> }`.
//!
//! The item's own fields: `size` (font size in world px), `align` (`left`, `center`, `right`) and
//! `wrap` (`true`: its width is set and the text wraps; unset: it grows with its text).

use serde_json::{Map, Value, json};

use crate::shapes::PALETTE;

/// Block types, as the doc editor's lists name them.
pub const BLOCK_TYPES: &[&str] = &["paragraph", "bullet", "ordered", "check"];

/// Marks that take no value.
pub const PLAIN_MARKS: &[&str] = &["bold", "italic", "strike", "code"];

/// Alignments of a text item.
pub const ALIGNS: &[&str] = &["left", "center", "right"];

/// The size a text item takes when none is given, and the range a size may take.
pub const DEFAULT_SIZE: f64 = 16.0;
pub const MIN_SIZE: f64 = 6.0;
pub const MAX_SIZE: f64 = 400.0;

/// Line height as a multiple of the size; matches the UI's layout.
const LINE_HEIGHT: f64 = 1.4;
/// A rough average glyph width as a multiple of the size, for a first box before the UI measures.
const GLYPH_WIDTH: f64 = 0.55;

/// More blocks than this is not board text; use a document.
const MAX_BLOCKS: usize = 500;

fn check_link(href: &Value) -> Result<(), String> {
    let ok = href.as_str().is_some_and(|href| {
        ["https://", "http://", "mailto:"]
            .iter()
            .any(|scheme| href.starts_with(scheme))
    });
    ok.then_some(())
        .ok_or_else(|| "a link must be an http, https or mailto URL".to_owned())
}

fn check_mark(mark: &Value) -> Result<(), String> {
    if mark
        .as_str()
        .is_some_and(|name| PLAIN_MARKS.contains(&name))
    {
        return Ok(());
    }
    let Some(object) = mark.as_object().filter(|object| object.len() == 1) else {
        return Err(format!(
            "a mark must be one of {}, {{ link }} or {{ color }}",
            PLAIN_MARKS.join(", ")
        ));
    };
    if let Some(href) = object.get("link") {
        return check_link(href);
    }
    match object.get("color").and_then(Value::as_str) {
        Some(name) if PALETTE.contains(&name) => Ok(()),
        _ => Err(format!("color must be one of {}", PALETTE.join(", "))),
    }
}

fn check_run(run: &Value) -> Result<(), String> {
    let Some(run) = run.as_object() else {
        return Err("a run must be { text, marks? }".to_owned());
    };
    if !run.get("text").is_some_and(Value::is_string) {
        return Err("a run needs its text".to_owned());
    }
    if let Some(key) = run
        .keys()
        .find(|key| !matches!(key.as_str(), "text" | "marks"))
    {
        return Err(format!("{key} is not part of a run"));
    }
    match run.get("marks") {
        None => Ok(()),
        Some(Value::Array(marks)) => marks.iter().try_for_each(check_mark),
        Some(_) => Err("marks must be a list".to_owned()),
    }
}

fn check_block(block: &Value) -> Result<(), String> {
    let Some(block) = block.as_object() else {
        return Err("a block must be { type, runs, checked? }".to_owned());
    };
    let kind = block
        .get("type")
        .and_then(Value::as_str)
        .unwrap_or_default();
    if !BLOCK_TYPES.contains(&kind) {
        return Err(format!(
            "a block type must be one of {}",
            BLOCK_TYPES.join(", ")
        ));
    }
    if let Some(key) = block
        .keys()
        .find(|key| !matches!(key.as_str(), "type" | "runs" | "checked"))
    {
        return Err(format!("{key} is not part of a block"));
    }
    if block.contains_key("checked") && (kind != "check" || !block["checked"].is_boolean()) {
        return Err("checked is a true or false on a check block".to_owned());
    }
    match block.get("runs") {
        Some(Value::Array(runs)) => runs.iter().try_for_each(check_run),
        _ => Err("a block needs runs, a list (empty for an empty line)".to_owned()),
    }
}

/// Checks a text item's `blocks`.
pub fn check_blocks(value: &Value) -> Result<(), String> {
    let Some(blocks) = value.as_array() else {
        return Err("blocks must be a list of blocks".to_owned());
    };
    if blocks.is_empty() || blocks.len() > MAX_BLOCKS {
        return Err(format!("blocks must hold 1 to {MAX_BLOCKS} blocks"));
    }
    blocks.iter().enumerate().try_for_each(|(index, block)| {
        check_block(block).map_err(|error| format!("block {index}: {error}"))
    })
}

/// The rule for one field of a text item, or `None` for a field with only a common rule.
pub fn check_field(field: &str, value: &Value) -> Option<Result<(), String>> {
    Some(match field {
        "blocks" => check_blocks(value),
        "size" => value
            .as_f64()
            .filter(|size| (MIN_SIZE..=MAX_SIZE).contains(size))
            .map(|_| ())
            .ok_or_else(|| format!("size must be from {MIN_SIZE} to {MAX_SIZE}")),
        "align" if !value.is_null() => value
            .as_str()
            .filter(|align| ALIGNS.contains(align))
            .map(|_| ())
            .ok_or_else(|| format!("align must be one of {}", ALIGNS.join(", "))),
        "wrap" if !value.is_null() => value
            .is_boolean()
            .then_some(())
            .ok_or_else(|| "wrap must be true or false".to_owned()),
        _ => return None,
    })
}

/// Plain text as blocks: one paragraph per line.
pub fn blocks_from_plain(text: &str) -> Value {
    let blocks: Vec<Value> = text
        .split('\n')
        .map(|line| {
            let runs = if line.is_empty() {
                json!([])
            } else {
                json!([{ "text": line }])
            };
            json!({ "type": "paragraph", "runs": runs })
        })
        .collect();
    Value::Array(blocks)
}

/// The plain text of `blocks`: one line per block, list markers left out. For `board.read` and
/// search.
pub fn plain_text(blocks: &Value) -> String {
    let line = |block: &Value| -> String {
        block
            .get("runs")
            .and_then(Value::as_array)
            .map(|runs| {
                runs.iter()
                    .filter_map(|run| run.get("text").and_then(Value::as_str))
                    .collect()
            })
            .unwrap_or_default()
    };
    blocks
        .as_array()
        .map(|blocks| blocks.iter().map(line).collect::<Vec<_>>().join("\n"))
        .unwrap_or_default()
}

/// A first box for new text: wide enough for its longest line (or the given width, wrapped),
/// tall enough for its lines. The UI measures the real box when it draws the item.
pub fn estimated_size(set: &Map<String, Value>) -> (f64, f64) {
    let size = set
        .get("size")
        .and_then(Value::as_f64)
        .unwrap_or(DEFAULT_SIZE);
    let text = set.get("blocks").map(plain_text).unwrap_or_default();
    let longest = text
        .lines()
        .map(|line| line.chars().count())
        .max()
        .unwrap_or(0);
    let natural = (longest.max(1) as f64) * size * GLYPH_WIDTH;
    let width = set
        .get("w")
        .and_then(Value::as_f64)
        .unwrap_or(natural.ceil());
    let per_line = (width / (size * GLYPH_WIDTH)).floor().max(1.0);
    let lines: f64 = text
        .split('\n')
        .map(|line| ((line.chars().count() as f64) / per_line).ceil().max(1.0))
        .sum();
    (width, (lines.max(1.0) * size * LINE_HEIGHT).ceil())
}
