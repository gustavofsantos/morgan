//! What an agent may write to a board item, field by field (#150). The op log's writer only
//! checks that a field exists on the record type; the item tools also check each value, so a bad
//! item is refused with its field named before anything is written.
//!
//! Item types grow as their issues land (#157 text, #163 frame, #159 group): a new field gets a
//! rule in `check_value`.

use serde_json::{Map, Value};

use super::resolve::field_is_known;
use crate::fractional::is_order_key;
use crate::shapes;

/// The item types the tools create. `board` is written by the `boards.*` tools instead.
pub const ITEM_TYPES: &[&str] = &["node", "connector", "shape", "text", "frame", "group"];

/// Fields Morgan sets itself; an agent never writes them.
const MORGAN_FIELDS: &[&str] = &["type", "created_at"];

/// Fields fixed once an item exists: a node points at one content, as a kind.
const FIXED_FIELDS: &[&str] = &["kind", "content_id"];

/// Node kinds an agent may create (session nodes are placed by the app).
fn agent_kinds() -> Vec<&'static str> {
    crate::components::COMPONENTS
        .iter()
        .filter(|spec| spec.agent_creatable)
        .map(|spec| spec.name)
        .collect()
}

/// Why one field of one item is refused.
#[derive(Debug, PartialEq, Eq)]
pub struct FieldError {
    pub field: String,
    pub message: String,
}

fn error(field: &str, message: impl Into<String>) -> FieldError {
    FieldError {
        field: field.to_owned(),
        message: message.into(),
    }
}

/// Checks the fields of an item to create. `has_new_content` is a node whose content Morgan
/// creates from the call's `text`, so it needs no `content_id`.
pub(crate) fn check_new(
    record_type: &str,
    fields: &Map<String, Value>,
    has_new_content: bool,
) -> Result<(), FieldError> {
    if !ITEM_TYPES.contains(&record_type) {
        return Err(error(
            "type",
            format!("must be one of {}", ITEM_TYPES.join(", ")),
        ));
    }
    let required: &[&str] = match record_type {
        "connector" => &["from", "to"],
        "node" if has_new_content => &["kind", "x", "y"],
        "node" => &["content_id", "x", "y"],
        // A shape's type and size default from the shape table.
        "shape" => &["x", "y"],
        _ => &["x", "y", "w", "h"],
    };
    if let Some(missing) = required.iter().find(|field| !fields.contains_key(**field)) {
        return Err(error(missing, "is required"));
    }
    if record_type == "node"
        && let Some(kind) = fields.get("kind")
        && !kind
            .as_str()
            .and_then(crate::components::component)
            .is_some_and(|spec| spec.agent_creatable)
    {
        return Err(error(
            "kind",
            format!("must be {}", agent_kinds().join(" or ")),
        ));
    }
    check_fields(record_type, fields)
}

/// Checks the fields of an update: no fixed field, and every value fits its field.
pub(crate) fn check_update(
    record_type: &str,
    fields: &Map<String, Value>,
) -> Result<(), FieldError> {
    if fields.is_empty() {
        return Err(error("fields", "sets nothing"));
    }
    if let Some(fixed) = fields
        .keys()
        .find(|field| FIXED_FIELDS.contains(&field.as_str()))
    {
        return Err(error(fixed, "cannot change; place a new node instead"));
    }
    check_fields(record_type, fields)
}

fn check_fields(record_type: &str, fields: &Map<String, Value>) -> Result<(), FieldError> {
    for (field, value) in fields {
        if MORGAN_FIELDS.contains(&field.as_str()) {
            return Err(error(field, "is set by Morgan"));
        }
        if !field_is_known(record_type, field) {
            return Err(error(field, format!("is not a field of {record_type}")));
        }
        check_value(record_type, (field, value)).map_err(|message| error(field, message))?;
    }
    Ok(())
}

/// The rule for one field's value. `null` unsets an optional field.
fn check_value(record_type: &str, (field, value): (&str, &Value)) -> Result<(), String> {
    if record_type == "shape" {
        match field {
            "shape"
                if !value
                    .as_str()
                    .is_some_and(|name| shapes::shape(name).is_some()) =>
            {
                let names: Vec<&str> = shapes::SHAPES.iter().map(|spec| spec.name).collect();
                return Err(format!("must be one of {}", names.join(", ")));
            }
            "text" if !(value.is_null() || value.is_string()) => {
                return Err("must be text".to_owned());
            }
            "style" => return shapes::check_style(value),
            _ => {}
        }
    }
    check_common(field, value).map_err(str::to_owned)
}

fn check_common(field: &str, value: &Value) -> Result<(), &'static str> {
    let ok = match field {
        "x" | "y" | "rotation" => value.as_f64().is_some_and(f64::is_finite),
        "w" | "h" => is_positive(value),
        "z" => value.as_str().is_some_and(is_order_key),
        "parent" => value.is_null() || value.is_string(),
        "locked" => value.is_boolean(),
        "archived_at" => value.is_null() || value.is_i64(),
        "kind" | "content_id" => value.as_str().is_some_and(|text| !text.is_empty()),
        "mode" => matches!(value.as_str(), Some("minimized" | "expanded")),
        "minimized_size" | "expanded_size" => value.is_null() || is_size(value),
        "from" | "to" => is_end(value),
        "label" => value.is_null() || value.is_string(),
        "style" => value.is_null() || value.is_object(),
        _ => true,
    };
    ok.then_some(()).ok_or(match field {
        "x" | "y" | "rotation" => "must be a finite number",
        "w" | "h" => "must be a number above 0",
        "z" => "must be a fractional order key such as a0",
        "mode" => "must be minimized or expanded",
        "minimized_size" | "expanded_size" => "must be { w, h } with both above 0",
        "from" | "to" => {
            "must be { id } of an item, { item } (an index into this call's items) or { x, y }"
        }
        "archived_at" => "must be ms since the epoch, or null to restore",
        _ => "has the wrong type",
    })
}

fn is_positive(value: &Value) -> bool {
    value
        .as_f64()
        .is_some_and(|number| number.is_finite() && number > 0.0)
}

fn is_size(value: &Value) -> bool {
    value.get("w").is_some_and(is_positive) && value.get("h").is_some_and(is_positive)
}

/// A connector end: bound to an item by `id`, to an item of the same call by `item`, or free at
/// a point.
fn is_end(value: &Value) -> bool {
    let Some(end) = value.as_object() else {
        return false;
    };
    let finite = |key: &str| {
        end.get(key)
            .and_then(Value::as_f64)
            .is_some_and(f64::is_finite)
    };
    end.get("id")
        .and_then(Value::as_str)
        .is_some_and(|id| !id.is_empty())
        || end.get("item").is_some_and(Value::is_u64)
        || (finite("x") && finite("y"))
}
