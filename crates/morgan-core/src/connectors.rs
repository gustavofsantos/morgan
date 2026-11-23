//! Board connectors (#156): the rules for a connector's ends, routing, arrowheads, label position
//! and style. A connector is a board item in the op log (a `connector` record). The UI mirrors
//! these tables in `ui/src/board/connectors/spec.ts`; add a value to both.
//!
//! An end is either bound, `{ "id": <item id>, "anchor"?: <anchor> }`, or free, `{ "x", "y" }`.
//! An anchor is a side (`top`, `right`, `bottom`, `left`), `center`, or a relative point
//! `{ "x", "y" }` (0 to 1 across the item's box, projected onto its outline). A bound end
//! without an anchor takes the point of the outline facing the other end, as connections always
//! did, so migrated connections draw unchanged.

use serde_json::{Map, Value};

use crate::shapes;

/// The named anchors of a bound end.
pub const ANCHORS: &[&str] = &["top", "right", "bottom", "left", "center"];

/// How the line runs between its ends. Unset is `straight`.
pub const ROUTINGS: &[&str] = &["straight", "elbow", "curved"];

/// The marks an end can carry. Unset is `none`.
pub const ARROWHEADS: &[&str] = &["none", "arrow", "triangle", "dot", "diamond"];

/// Style keys a connector takes: a shape's stroke keys, without `fill`.
const STYLE_KEYS: &[&str] = &["stroke", "stroke_width", "dash", "opacity"];

fn finite(object: &Map<String, Value>, key: &str) -> bool {
    object
        .get(key)
        .and_then(Value::as_f64)
        .is_some_and(f64::is_finite)
}

fn unit(object: &Map<String, Value>, key: &str) -> bool {
    object
        .get(key)
        .and_then(Value::as_f64)
        .is_some_and(|value| (0.0..=1.0).contains(&value))
}

/// Checks an anchor: a named one or a relative point inside the item's box.
pub fn check_anchor(value: &Value) -> Result<(), String> {
    if value.as_str().is_some_and(|name| ANCHORS.contains(&name)) {
        return Ok(());
    }
    if let Some(point) = value.as_object()
        && point.len() == 2
        && unit(point, "x")
        && unit(point, "y")
    {
        return Ok(());
    }
    Err(format!(
        "anchor must be one of {} or a relative point {{ x, y }} from 0 to 1",
        ANCHORS.join(", ")
    ))
}

/// Checks one end: bound by `id` (or `item`, an index into the same call) with an optional
/// anchor, or free at a finite point. Nothing else may be in it.
pub fn check_end(value: &Value) -> Result<(), String> {
    const SHAPE: &str = "must be { id, anchor? } of an item, { item, anchor? } (an index into this call's items) or { x, y }";
    let Some(end) = value.as_object() else {
        return Err(SHAPE.to_owned());
    };
    let by_id = end
        .get("id")
        .and_then(Value::as_str)
        .is_some_and(|id| !id.is_empty());
    let by_item = end.get("item").is_some_and(Value::is_u64);
    if by_id || by_item {
        if let Some(extra) = end
            .keys()
            .find(|key| !matches!(key.as_str(), "id" | "item" | "anchor"))
        {
            return Err(format!("{extra} is not part of a bound end; {SHAPE}"));
        }
        return end.get("anchor").map_or(Ok(()), check_anchor);
    }
    if finite(end, "x") && finite(end, "y") && end.len() == 2 {
        return Ok(());
    }
    Err(SHAPE.to_owned())
}

/// Checks `arrows`: `{ from?, to? }`, each an arrowhead name. `null` unsets it.
pub fn check_arrows(value: &Value) -> Result<(), String> {
    if value.is_null() {
        return Ok(());
    }
    let message = || {
        format!(
            "arrows must be {{ from?, to? }}, each one of {}",
            ARROWHEADS.join(", ")
        )
    };
    let Some(arrows) = value.as_object() else {
        return Err(message());
    };
    let ok = arrows.iter().all(|(end, head)| {
        matches!(end.as_str(), "from" | "to")
            && head.as_str().is_some_and(|name| ARROWHEADS.contains(&name))
    });
    ok.then_some(()).ok_or_else(message)
}

/// Checks `routing`. `null` unsets it (straight).
pub fn check_routing(value: &Value) -> Result<(), String> {
    if value.is_null() || value.as_str().is_some_and(|name| ROUTINGS.contains(&name)) {
        return Ok(());
    }
    Err(format!("routing must be one of {}", ROUTINGS.join(", ")))
}

/// Checks `label_at`: where the label sits along the line, 0 (the `from` end) to 1. `null`
/// unsets it (the middle).
pub fn check_label_at(value: &Value) -> Result<(), String> {
    if value.is_null() || value.as_f64().is_some_and(|at| (0.0..=1.0).contains(&at)) {
        return Ok(());
    }
    Err("label_at must be from 0 to 1".to_owned())
}

/// Checks `bend`: an elbow's middle segment, moved by this many world pixels from where the
/// router puts it. `null` unsets it.
pub fn check_bend(value: &Value) -> Result<(), String> {
    if value.is_null() || value.as_f64().is_some_and(f64::is_finite) {
        return Ok(());
    }
    Err("bend must be a finite number".to_owned())
}

/// Checks a connector's `style`: the stroke keys of a shape's style (no `fill`).
pub fn check_style(value: &Value) -> Result<(), String> {
    if let Some(style) = value.as_object()
        && let Some(key) = style.keys().find(|key| !STYLE_KEYS.contains(&key.as_str()))
    {
        return Err(format!(
            "{key} is not a connector style key; use {}",
            STYLE_KEYS.join(", ")
        ));
    }
    shapes::check_style(value)
}

/// The rule for one connector field, or `None` for a field with only a common rule.
pub fn check_field(field: &str, value: &Value) -> Option<Result<(), String>> {
    Some(match field {
        "from" | "to" => check_end(value),
        "routing" => check_routing(value),
        "arrows" => check_arrows(value),
        "label_at" => check_label_at(value),
        "bend" => check_bend(value),
        "style" => check_style(value),
        _ => return None,
    })
}
