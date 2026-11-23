//! Reading part of a board (#150): the active items inside a rectangle or a frame, for
//! `board.read` on large boards. Bounds are the item's unrotated `x, y, w, h`; a connector is in
//! the region when one of its ends is (an item it is bound to, or its free point).

use serde_json::Value;

use super::resolve::{Record, State};
use super::snapshot;
use crate::board::Content;
use crate::{Error, Result, Store, replay_doc};

/// A rectangle in world coordinates.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Region {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

impl Region {
    fn intersects(&self, other: &Region) -> bool {
        self.x <= other.x + other.w
            && other.x <= self.x + self.w
            && self.y <= other.y + other.h
            && other.y <= self.y + self.h
    }

    fn contains_point(&self, x: f64, y: f64) -> bool {
        x >= self.x && x <= self.x + self.w && y >= self.y && y <= self.y + self.h
    }
}

/// Which part of the board to read.
#[derive(Clone, Debug, Default)]
pub enum Area {
    #[default]
    All,
    Rect(Region),
    /// Everything inside a frame's bounds, the frame included.
    Frame(String),
}

fn number(record: &Record, field: &str) -> Option<f64> {
    record.get(field).and_then(Value::as_f64)
}

/// The item's bounds, when it has them.
pub fn bounds(record: &Record) -> Option<Region> {
    Some(Region {
        x: number(record, "x")?,
        y: number(record, "y")?,
        w: number(record, "w")?,
        h: number(record, "h")?,
    })
}

fn is_active_item(record: &Record) -> bool {
    let item = record.get("type").and_then(Value::as_str) != Some("board");
    item && !record.contains_key("archived_at")
}

/// A connector shows only while every item it is bound to is active (as connections did on
/// Automerge boards); a free end needs nothing.
fn ends_are_active(state: &State, record: &Record) -> bool {
    ["from", "to"].iter().all(|end| {
        match record
            .get(*end)
            .and_then(|end| end.get("id"))
            .and_then(Value::as_str)
        {
            Some(id) => state.get(id).is_some_and(is_active_item),
            None => true,
        }
    })
}

fn end_inside(state: &State, region: &Region, end: Option<&Value>) -> bool {
    let Some(end) = end else { return false };
    if let Some(id) = end.get("id").and_then(Value::as_str) {
        return state
            .get(id)
            .and_then(bounds)
            .is_some_and(|item| region.intersects(&item));
    }
    match (
        end.get("x").and_then(Value::as_f64),
        end.get("y").and_then(Value::as_f64),
    ) {
        (Some(x), Some(y)) => region.contains_point(x, y),
        _ => false,
    }
}

fn inside(state: &State, region: &Region, record: &Record) -> bool {
    match bounds(record) {
        Some(item) => region.intersects(&item),
        None => {
            end_inside(state, region, record.get("from"))
                || end_inside(state, region, record.get("to"))
        }
    }
}

/// The active items of `state` in `area`, by id, in id order.
pub fn select(state: &State, area: &Area) -> Result<Vec<(String, Record)>> {
    let region = match area {
        Area::All => None,
        Area::Rect(region) => Some(*region),
        Area::Frame(id) => Some(
            state
                .get(id)
                .filter(|record| record.get("type").and_then(Value::as_str) == Some("frame"))
                .and_then(bounds)
                .ok_or_else(|| {
                    Error::InvalidBoardEdit(format!("{id} is not a frame on this board"))
                })?,
        ),
    };
    Ok(state
        .iter()
        .filter(|(_, record)| is_active_item(record) && ends_are_active(state, record))
        .filter(|(_, record)| region.is_none_or(|region| inside(state, &region, record)))
        .map(|(id, record)| (id.clone(), record.clone()))
        .collect())
}

impl Store {
    /// The board's active items in `area` (every item for `Area::All`).
    pub fn read_items(&self, board_id: &str, area: &Area) -> Result<Vec<(String, Record)>> {
        self.read_items_at(board_id, area, None)
    }

    /// The board's active items in `area` as of `at_seq` (the latest when `None`), with the
    /// board's own record, for reading a past version (#154).
    pub fn read_items_at(
        &self,
        board_id: &str,
        area: &Area,
        at_seq: Option<i64>,
    ) -> Result<Vec<(String, Record)>> {
        let state = snapshot::load(&self.conn, board_id, at_seq, true)?.state;
        select(&state, area)
    }

    /// The board's own record as of `at_seq` (the latest when `None`).
    pub fn board_record_at(&self, board_id: &str, at_seq: Option<i64>) -> Result<Option<Record>> {
        if !super::write::has_ops(&self.conn, board_id)? {
            return Ok(None);
        }
        let mut state = snapshot::load(&self.conn, board_id, at_seq, true)?.state;
        Ok(state.remove(board_id))
    }

    /// A document's title or a post-it's full text, for summaries.
    pub fn content_text(&self, content_id: &str) -> Result<String> {
        let doc = replay_doc(&self.conn, content_id)?;
        let content = Content {
            tracked: crate::board::TrackedDoc::loaded(content_id.to_owned(), doc),
        };
        Ok(content.text())
    }

    /// The board's own record (title, pin, archive, tags).
    pub fn board_record(&self, board_id: &str) -> Result<Option<Record>> {
        super::tags::board_record(&self.conn, board_id)
    }
}
