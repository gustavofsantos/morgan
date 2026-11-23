//! The board's record schema and last-writer-wins resolution.
//!
//! Readers skip ops on record types this build does not know and ignore fields it does not know,
//! so an older build keeps working on a newer board. Writers are strict: they only write known
//! types and fields, so every op this build writes has an exact inverse (`prev`).

use std::collections::BTreeMap;

use serde_json::{Map, Value};

/// One record: its fields as JSON values. `type` is always present.
pub type Record = Map<String, Value>;

/// The resolved board: record id to record.
pub type State = BTreeMap<String, Record>;

const TYPE: &str = "type";
const COMMON_FIELDS: &[&str] = &[
    "type",
    "x",
    "y",
    "w",
    "h",
    "rotation",
    "z",
    "parent",
    "locked",
    "created_at",
    "archived_at",
];
const BOARD_FIELDS: &[&str] = &["type", "title", "pinned", "archived_at", "tag_ids"];
const NODE_FIELDS: &[&str] = &[
    "kind",
    "content_id",
    "mode",
    "minimized_size",
    "expanded_size",
];
/// Ends, label and style; `routing`, `arrows`, `label_at` and `bend` arrive with connectors v2
/// (#156, rules in connectors.rs).
const CONNECTOR_FIELDS: &[&str] = &[
    "from", "to", "label", "style", "routing", "arrows", "label_at", "bend",
];
/// `shape` is the type (shapes.rs), `text` its plain text, `style` its palette choices. Rich text
/// arrives with board text (#157).
const SHAPE_FIELDS: &[&str] = &["shape", "text", "style"];

/// Rich text, font size, alignment, and whether the width is set (#157, rules in board_text.rs).
const TEXT_FIELDS: &[&str] = &["blocks", "size", "align", "wrap"];

/// Whether this build knows the record type. Ops on other types are skipped on read.
pub fn type_is_known(record_type: &str) -> bool {
    matches!(
        record_type,
        "board" | "node" | "connector" | "shape" | "text" | "frame" | "group"
    )
}

/// Whether this build knows `field` on `record_type`. Unknown fields are skipped on read.
pub fn field_is_known(record_type: &str, field: &str) -> bool {
    let specific: &[&str] = match record_type {
        "board" => BOARD_FIELDS,
        "node" => NODE_FIELDS,
        "connector" => CONNECTOR_FIELDS,
        "shape" => SHAPE_FIELDS,
        "text" => TEXT_FIELDS,
        "frame" | "group" => &[],
        _ => return false,
    };
    COMMON_FIELDS.contains(&field) || specific.contains(&field)
}

fn type_of(record: &Record) -> Option<&str> {
    record.get(TYPE).and_then(Value::as_str)
}

/// Applies one op to the resolved state, last writer wins per field. `null` unsets a field.
/// An op on an unknown type, an unknown field, or a record of another type is skipped.
pub fn apply(state: &mut State, record_id: &str, record_type: &str, set: &Map<String, Value>) {
    if !type_is_known(record_type) {
        return;
    }
    let record = state.entry(record_id.to_owned()).or_insert_with(|| {
        let mut record = Record::new();
        record.insert(TYPE.to_owned(), Value::String(record_type.to_owned()));
        record
    });
    if type_of(record) != Some(record_type) {
        return;
    }
    for (field, value) in set {
        if field == TYPE || !field_is_known(record_type, field) {
            continue;
        }
        if value.is_null() {
            record.remove(field);
        } else {
            record.insert(field.clone(), value.clone());
        }
    }
}

/// The values an op replaces: for each key of `set`, the current value or `null` when absent.
pub fn prev_of(state: &State, record_id: &str, set: &Map<String, Value>) -> Map<String, Value> {
    let current = state.get(record_id);
    set.keys()
        .map(|field| {
            let value = current
                .and_then(|record| record.get(field))
                .cloned()
                .unwrap_or(Value::Null);
            (field.clone(), value)
        })
        .collect()
}

/// Why a write is refused, as a message for the caller. `None` when the op may be written.
pub fn refusal(
    state: &State,
    board_id: &str,
    op: (&str, &str, &Map<String, Value>),
) -> Option<String> {
    let (record_id, record_type, set) = op;
    if record_id.is_empty() {
        return Some("record id is empty".to_owned());
    }
    if !type_is_known(record_type) {
        return Some(format!("unknown record type {record_type}"));
    }
    if record_type == "board" && record_id != board_id {
        return Some("a board record's id is its board id".to_owned());
    }
    if set.is_empty() {
        return Some(format!("op on {record_id} sets no fields"));
    }
    if let Some(field) = set.keys().find(|field| !field_is_known(record_type, field)) {
        return Some(format!("unknown field {field} on {record_type}"));
    }
    let type_value = set.get(TYPE).and_then(Value::as_str);
    if set.contains_key(TYPE) && type_value != Some(record_type) {
        return Some(format!("type of {record_id} must be {record_type}"));
    }
    match state.get(record_id) {
        Some(existing) if type_of(existing) != Some(record_type) => {
            Some(format!("record {record_id} has another type"))
        }
        None if type_value != Some(record_type) => Some(format!(
            "the first op on {record_id} must set type to {record_type}"
        )),
        _ => None,
    }
}
