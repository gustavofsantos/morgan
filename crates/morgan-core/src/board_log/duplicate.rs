//! The items of a duplicated op-log board (#178): every active item under a new id, notes copied
//! (a note lives on one board), terminals copied as new rows in the same folder, documents shared,
//! connector ends and parents remapped. A connector
//! whose bound item was not copied (it is archived) is left out.

use rusqlite::Transaction;
use serde_json::{Value, json};

use super::OpInput;
use super::boards_op::IdMap;
use super::resolve::{Record, State};
use crate::board::{Content, NodeKind, TrackedDoc, new_id};
use crate::tags::write_item_tag_ids;
use crate::{Appended, Result, append_changes, replay_doc};

fn str_of<'a>(record: &'a Record, field: &str) -> Option<&'a str> {
    record.get(field).and_then(Value::as_str)
}

fn copied<'a>(state: &'a State, board_id: &str) -> Vec<(&'a String, &'a Record)> {
    state
        .iter()
        .filter(|(id, record)| *id != board_id && !record.contains_key("archived_at"))
        .collect()
}

/// A fresh copy of content owned by one node (a note: text and tags) under a new content id.
fn copy_note(tx: &Transaction<'_>, content_id: &str, appended: &mut Appended) -> Result<String> {
    let note = Content {
        tracked: TrackedDoc::loaded(content_id.to_owned(), replay_doc(tx, content_id)?),
    };
    let kind = note.kind().unwrap_or(NodeKind::PostIt);
    let mut fresh = Content::create(kind, &note.text())?;
    write_item_tag_ids(fresh.tracked_mut().doc_mut(), &note.tag_ids())?;
    append_changes(tx, fresh.tracked_mut(), kind.as_str(), appended)?;
    Ok(fresh.id().to_owned())
}

/// Rewrites a connector end bound to an item; `None` when that item was not copied.
fn remap_end(ids: &IdMap, end: &Value) -> Option<Value> {
    let Some(old) = end.get("id").and_then(Value::as_str) else {
        return Some(end.clone());
    };
    let mut bound = end.as_object()?.clone();
    bound.insert("id".to_owned(), json!(ids.get(old)?));
    Some(Value::Object(bound))
}

fn remap(record: &Record, ids: &IdMap) -> Option<Record> {
    let mut set = record.clone();
    for end in ["from", "to"] {
        if let Some(value) = record.get(end) {
            set.insert(end.to_owned(), remap_end(ids, value)?);
        }
    }
    if let Some(parent) = str_of(record, "parent") {
        set.insert(
            "parent".to_owned(),
            ids.get(parent).map_or(Value::Null, |id| json!(id)),
        );
    }
    Some(set)
}

/// The ops that write the copy's items.
pub(crate) fn copy_items(
    tx: &Transaction<'_>,
    state: &State,
    board_id: &str,
) -> Result<Vec<OpInput>> {
    let items = copied(state, board_id);
    let ids: IdMap = items
        .iter()
        .map(|(id, _)| ((*id).clone(), new_id()))
        .collect();
    let mut notes: IdMap = IdMap::new();
    let mut appended = Appended::default();
    let mut ops = Vec::with_capacity(items.len());
    for (old_id, record) in items {
        let Some(mut set) = remap(record, &ids) else {
            continue;
        };
        let kind = str_of(record, "kind");
        let is_owned = kind.is_some_and(crate::components::owns_content);
        if let (true, Some(content_id)) = (is_owned, str_of(record, "content_id")) {
            let fresh = match notes.get(content_id) {
                Some(id) => id.clone(),
                // A terminal's copy is a new row in the same folder, not started (#182).
                None if kind == Some("terminal") => {
                    crate::terminals::copy_terminal(tx, content_id)?
                }
                None => copy_note(tx, content_id, &mut appended)?,
            };
            notes.insert(content_id.to_owned(), fresh.clone());
            set.insert("content_id".to_owned(), json!(fresh));
        }
        ops.push(OpInput {
            record_id: ids[old_id].clone(),
            record_type: str_of(record, "type").unwrap_or_default().to_owned(),
            set,
        });
    }
    Ok(ops)
}
