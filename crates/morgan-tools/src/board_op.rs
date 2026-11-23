//! The original board tools (`board.read`, `node.create`, `postit.create`, `node.move`,
//! `connection.create`) on a board whose records live in the op log: each one is a call to the
//! item handlers (#150), so it writes one attributed batch.

use morgan_core::board_log::region::{Area, bounds};
use morgan_core::board_log::{ItemUpdate, NewItem, Record};
use morgan_core::board_text::plain_text;
use rmcp::schemars;
use serde::Serialize;
use serde_json::{Map, Value, json};

use crate::components::component_tools;
use crate::registry::{ToolContext, ToolError};

/// Items beyond this many make an unfiltered read say how to narrow it instead of listing them.
pub(crate) const READ_LIMIT: usize = 500;

/// An item other than a node or a connector (shape, text, frame, group), with its fields.
#[derive(Serialize, schemars::JsonSchema)]
pub(crate) struct ItemView {
    pub id: String,
    #[serde(rename = "type")]
    pub item_type: String,
    pub fields: Map<String, Value>,
    /// A text item's words as plain text, one line per block (its `blocks` hold the formatting).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
}

/// What an op-log board holds in the read area, split the way `board.read` reports it.
#[derive(Default)]
pub(crate) struct OpRead {
    pub nodes: Vec<(String, Record, String)>,
    pub connectors: Vec<(String, Record)>,
    pub items: Vec<ItemView>,
    pub note: Option<String>,
}

fn str_field<'a>(record: &'a Record, field: &str) -> &'a str {
    record
        .get(field)
        .and_then(Value::as_str)
        .unwrap_or_default()
}

pub(crate) fn read(
    cx: &mut ToolContext<'_>,
    board_id: &str,
    area: &Area,
    at_seq: Option<i64>,
) -> Result<OpRead, ToolError> {
    let records = cx.store.read_items_at(board_id, area, at_seq)?;
    if matches!(area, Area::All) && records.len() > READ_LIMIT {
        return Ok(OpRead {
            note: Some(format!(
                "This board has {} items, too many to list. Call board.read again with a region {{ x, y, w, h }} or a frame_id to read part of it.",
                records.len()
            )),
            ..OpRead::default()
        });
    }
    let mut read = OpRead::default();
    for (id, record) in records {
        match str_field(&record, "type") {
            "node" => {
                // A kind from a newer build is skipped, as the core skips it.
                let Some(component) = component_tools(str_field(&record, "kind")) else {
                    continue;
                };
                let text = (component.summary)(cx.store, str_field(&record, "content_id"));
                read.nodes.push((id, record, text));
            }
            "connector" => read.connectors.push((id, record)),
            item_type => read.items.push(ItemView {
                id,
                item_type: item_type.to_owned(),
                text: (item_type == "text")
                    .then(|| record.get("blocks").map(plain_text).unwrap_or_default()),
                fields: record,
            }),
        }
    }
    Ok(read)
}

/// A node's bounds, for callers that already know it is placed.
pub(crate) fn node_box(record: &Record) -> (f64, f64, f64, f64) {
    bounds(record).map_or((0.0, 0.0, 0.0, 0.0), |b| (b.x, b.y, b.w, b.h))
}

/// The id a connector end is bound to, if any.
pub(crate) fn end_id(record: &Record, end: &str) -> String {
    record
        .get(end)
        .and_then(|end| end.get("id"))
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned()
}

/// Places a new or existing content as one node. Returns `(node_id, content_id)`.
pub(crate) fn create_node(
    cx: &mut ToolContext<'_>,
    board_id: &str,
    fields: Map<String, Value>,
    text: Option<String>,
) -> Result<(String, String), ToolError> {
    let item = NewItem {
        record_type: "node".to_owned(),
        fields,
        text,
    };
    let ids = cx.store.create_items(board_id, &[item])?;
    let node_id = ids.into_iter().next().unwrap_or_default();
    let content_id = cx
        .store
        .read_items(board_id, &Area::All)?
        .into_iter()
        .find(|(id, _)| *id == node_id)
        .map(|(_, record)| str_field(&record, "content_id").to_owned())
        .unwrap_or_default();
    Ok((node_id, content_id))
}

pub(crate) fn move_node(
    cx: &mut ToolContext<'_>,
    board_id: &str,
    node_id: &str,
    at: (f64, f64),
) -> Result<(), ToolError> {
    let update = ItemUpdate {
        id: node_id.to_owned(),
        fields: Map::from_iter([("x".to_owned(), json!(at.0)), ("y".to_owned(), json!(at.1))]),
    };
    Ok(cx.store.update_items(board_id, &[update])?)
}

pub(crate) fn connect(
    cx: &mut ToolContext<'_>,
    board_id: &str,
    ends: (&str, &str),
    label: Option<&str>,
) -> Result<String, ToolError> {
    let mut fields = Map::from_iter([
        ("from".to_owned(), json!({ "id": ends.0 })),
        ("to".to_owned(), json!({ "id": ends.1 })),
    ]);
    if let Some(label) = label {
        fields.insert("label".to_owned(), json!(label));
    }
    let item = NewItem {
        record_type: "connector".to_owned(),
        fields,
        text: None,
    };
    let ids = cx.store.create_items(board_id, &[item])?;
    Ok(ids.into_iter().next().unwrap_or_default())
}

/// The content of a post-it node, for `postit.promote`.
pub(crate) fn postit_content(
    cx: &mut ToolContext<'_>,
    board_id: &str,
    node_id: &str,
) -> Result<String, ToolError> {
    let record = cx
        .store
        .read_items(board_id, &Area::All)?
        .into_iter()
        .find(|(id, _)| id == node_id)
        .map(|(_, record)| record)
        .ok_or_else(|| ToolError::invalid("post-it node is missing"))?;
    if str_field(&record, "kind") != "postit" {
        return Err(ToolError::invalid("node is not a post-it"));
    }
    Ok(str_field(&record, "content_id").to_owned())
}
