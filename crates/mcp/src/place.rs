//! Where an agent's note goes when it gives no position: under the notes already there, lined up
//! with the leftmost, so a run of new notes reads as a column.

use morgan_core::{Core, Ctx};
use morgan_protocol::{Address, Command, Note};

use crate::tools::ToolError;

const GAP: f64 = 24.0;
/// About how many characters fit on a line of a 260 px note, and how tall a line is.
const CHARS_PER_LINE: f64 = 34.0;
const LINE_HEIGHT: f64 = 19.5;
const PADDING: f64 = 24.0;
const GROW_MAX: f64 = 320.0;

pub fn below_last(core: &mut Core, ctx: &Ctx, board: &str) -> Result<(f64, f64), ToolError> {
    let content = core.execute(
        ctx,
        Command::Read {
            uri: Address::board(board),
        },
    )?;
    let notes: Vec<Note> = content
        .get("notes")
        .cloned()
        .and_then(|notes| serde_json::from_value(notes).ok())
        .unwrap_or_default();
    Ok(spot(&notes))
}

fn spot(notes: &[Note]) -> (f64, f64) {
    let left = notes.iter().map(|note| note.x).reduce(f64::min);
    let bottom = notes
        .iter()
        .map(|note| note.y + drawn_height(note))
        .reduce(f64::max);
    match (left, bottom) {
        (Some(x), Some(bottom)) => (x, bottom + GAP),
        _ => (0.0, 0.0),
    }
}

/// The height the app draws a note at: its own, or taller with its text, up to where it scrolls.
fn drawn_height(note: &Note) -> f64 {
    let per_line = (CHARS_PER_LINE * note.w / 260.0).max(1.0);
    let lines: f64 = note
        .text
        .split('\n')
        .map(|line| (line.chars().count() as f64 / per_line).ceil().max(1.0))
        .sum();
    note.h.max((PADDING + lines * LINE_HEIGHT).min(GROW_MAX))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn note(x: f64, y: f64, text: &str) -> Note {
        serde_json::from_value(serde_json::json!({
            "id": "n", "address": "morgan://note/n", "boardId": "b", "text": text,
            "color": "yellow", "author": {"kind": "person"}, "x": x, "y": y, "w": 260.0,
            "h": 64.0, "z": 1.0, "column": null, "order": null, "originBoardId": null,
            "archivedAt": null
        }))
        .unwrap()
    }

    #[test]
    fn an_empty_board_starts_at_the_origin() {
        assert_eq!(spot(&[]), (0.0, 0.0));
    }

    #[test]
    fn a_new_note_goes_under_the_lowest_one() {
        let notes = [note(-100.0, 0.0, "a"), note(40.0, 200.0, "b")];
        assert_eq!(spot(&notes), (-100.0, 288.0));
    }

    #[test]
    fn long_text_counts_as_taller() {
        let long = "palavra ".repeat(40);
        let (_, y) = spot(&[note(0.0, 0.0, &long)]);
        assert!(y > 64.0 + GAP, "{y}");
    }
}
