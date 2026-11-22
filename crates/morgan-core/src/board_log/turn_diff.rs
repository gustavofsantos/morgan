//! What one agent turn changed on op-log boards, item by item (#149), in the same `ChangedItem`
//! and `Edit` shapes as Automerge boards, so the Changes tab reads both.

use serde_json::Value;

use super::resolve::Record;
use super::snapshot;
use super::turns::{TurnRecord, ops_with_message, turn_records};
use crate::changes::{Aspect, ChangeKind, ChangedItem, Edit};
use crate::{Result, Store};

impl Store {
    /// One `ChangedItem` per op-log board the turn wrote to, with an edit per record.
    pub(crate) fn op_board_changes(&self, message: &str) -> Result<Vec<ChangedItem>> {
        let mut items = Vec::new();
        for (board_id, ops) in ops_with_message(&self.conn, message)? {
            let last = ops.last().map_or(0, |op| op.seq);
            let state = snapshot::load(&self.conn, &board_id, Some(last), true)?.state;
            let empty = Record::new();
            let edits: Vec<Edit> = turn_records(&ops)
                .iter()
                .filter_map(|record| {
                    let at_end = state.get(&record.record_id).unwrap_or(&empty);
                    self.record_edit(record, at_end)
                })
                .collect();
            if edits.is_empty() {
                continue;
            }
            let title = state.get(&board_id).map(super::tags::title);
            items.push(ChangedItem {
                doc_id: board_id,
                kind: "board".to_owned(),
                title: title.unwrap_or_default(),
                placements: Vec::new(),
                edits,
            });
        }
        Ok(items)
    }

    /// The edit one record shows, or `None` when the turn left it as it was.
    fn record_edit(&self, record: &TurnRecord, at_end: &Record) -> Option<Edit> {
        if record.record_type == "board" {
            return title_edit(record);
        }
        let (change, aspects) = change_of(record)?;
        if record.record_type == "connector" {
            return Some(Edit::Connection {
                connection_id: record.record_id.clone(),
                change,
                from_node: end_id(at_end.get("from")),
                to_node: end_id(at_end.get("to")),
                label: text(at_end, "label"),
                aspects,
            });
        }
        let position = |x: Option<&Value>, y: Option<&Value>| Some((x?.as_f64()?, y?.as_f64()?));
        let to = position(at_end.get("x"), at_end.get("y"));
        let from = position(
            record.before("x").or_else(|| at_end.get("x")),
            record.before("y").or_else(|| at_end.get("y")),
        );
        let content_id = text(at_end, "content_id").unwrap_or_default();
        Some(Edit::Node {
            node_id: record.record_id.clone(),
            change,
            node_kind: text(at_end, "kind").unwrap_or_else(|| record.record_type.clone()),
            title: self.content_title(&content_id),
            content_id,
            from: if change == ChangeKind::Added {
                None
            } else {
                from
            },
            to: if change == ChangeKind::Removed {
                None
            } else {
                to
            },
            aspects,
        })
    }
}

/// A board record's title change, as a document's title change reads.
fn title_edit(record: &TurnRecord) -> Option<Edit> {
    let change = record.fields.get("title")?;
    let as_text = |value: &Value| value.as_str().unwrap_or_default().to_owned();
    (change.before != change.after).then(|| Edit::Text {
        before: as_text(&change.before),
        after: as_text(&change.after),
    })
}

/// Added (created or restored), removed (archived), moved (only its place changed) or edited,
/// with what the edit did. `None` when every field ends where it started.
fn change_of(record: &TurnRecord) -> Option<(ChangeKind, Vec<Aspect>)> {
    if record.created() {
        return Some((ChangeKind::Added, Vec::new()));
    }
    let changed: Vec<&str> = record
        .fields
        .iter()
        .filter(|(_, change)| change.before != change.after)
        .map(|(field, _)| field.as_str())
        .collect();
    if changed.is_empty() {
        return None;
    }
    if let Some(archive) = record.fields.get("archived_at")
        && archive.before.is_null() != archive.after.is_null()
    {
        let change = if archive.after.is_null() {
            ChangeKind::Added
        } else {
            ChangeKind::Removed
        };
        return Some((change, Vec::new()));
    }
    let mut aspects: Vec<Aspect> = changed.iter().filter_map(|f| Aspect::of_field(f)).collect();
    aspects.sort();
    aspects.dedup();
    let change = if aspects == [Aspect::Moved] {
        ChangeKind::Moved
    } else {
        ChangeKind::Edited
    };
    Some((change, aspects))
}

/// The item id a connector end is bound to; empty for a free end.
fn end_id(end: Option<&Value>) -> String {
    end.and_then(|end| end.get("id"))
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned()
}

fn text(record: &Record, field: &str) -> Option<String> {
    record.get(field).and_then(Value::as_str).map(str::to_owned)
}
