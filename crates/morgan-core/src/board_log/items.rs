//! Board items for tools and agents (#150): create, update and archive many items in one batch.
//!
//! Each call is one transaction and one batch, attributed to the caller (the thread's attribution
//! scope), so Revert turn undoes it as a unit. Every item is checked first (`validate`); a bad
//! item writes nothing and names its index and field.

use rusqlite::{Transaction, TransactionBehavior};
use serde_json::{Map, Value, json};

use super::resolve::{Record, State};
use super::{OpInput, snapshot, validate, write};
use crate::board::{Content, NodeKind, new_id, now_ms};
use crate::components::{ContentSource, CopyMode, component};
use crate::fractional::key_between;
use crate::{Appended, Error, Result, Store, append_changes};
use crate::{board_text, shapes};

/// One item to create. A `node` without `content_id` gets new content of its `kind`, with `text`
/// as the document title or the post-it text.
#[derive(Clone, Debug, Default)]
pub struct NewItem {
    pub record_type: String,
    pub fields: Map<String, Value>,
    pub text: Option<String>,
}

/// Fields to set on one existing item.
#[derive(Clone, Debug)]
pub struct ItemUpdate {
    pub id: String,
    pub fields: Map<String, Value>,
}

fn invalid(index: usize, field: &str, message: impl Into<String>) -> Error {
    Error::InvalidItem {
        index,
        field: field.to_owned(),
        message: message.into(),
    }
}

fn field_error(index: usize) -> impl Fn(validate::FieldError) -> Error {
    move |error| invalid(index, &error.field, error.message)
}

impl Store {
    /// Whether the board's records live in the op log (it was created there or migrated).
    pub fn board_on_op_log(&self, board_id: &str) -> Result<bool> {
        write::has_ops(&self.conn, board_id)
    }

    /// The board tools act on when the caller names none: the one the app opened last.
    pub fn default_board(&mut self) -> Result<String> {
        match self.default_board_id()? {
            Some(id) => Ok(id),
            None => self.create_default_op_board(),
        }
    }

    /// Creates items in one batch and returns their ids, in order.
    pub fn create_items(&mut self, board_id: &str, items: &[NewItem]) -> Result<Vec<String>> {
        let tx = self
            .conn
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let state = snapshot::load(&tx, board_id, None, true)?.state;
        let ids: Vec<String> = items.iter().map(|_| new_id()).collect();
        let mut build = Build {
            tx: &tx,
            state: &state,
            ids: &ids,
            z: top_z(&state),
            appended: Appended::default(),
        };
        let mut ops = Vec::with_capacity(items.len());
        for (index, item) in items.iter().enumerate() {
            ops.push(build.op(index, item)?);
        }
        write::write_batch(&tx, board_id, &new_id(), &ops, &write::Writer::current())?;
        tx.commit()?;
        Ok(ids)
    }

    /// Sets fields on many items in one batch.
    pub fn update_items(&mut self, board_id: &str, updates: &[ItemUpdate]) -> Result<()> {
        let tx = self
            .conn
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let state = snapshot::load(&tx, board_id, None, true)?.state;
        let mut ops = Vec::with_capacity(updates.len());
        for (index, update) in updates.iter().enumerate() {
            let record_type = item_type(&state, index, &update.id)?;
            validate::check_update(record_type, &update.fields).map_err(field_error(index))?;
            for end in ["from", "to"] {
                check_end(&state, &[], index, end, update.fields.get(end))?;
            }
            ops.push(OpInput {
                record_id: update.id.clone(),
                record_type: record_type.to_owned(),
                set: update.fields.clone(),
            });
        }
        write::write_batch(&tx, board_id, &new_id(), &ops, &write::Writer::current())?;
        tx.commit()?;
        Ok(())
    }

    /// Archives items (no hard deletes) and the connectors bound to them, in one batch. Archiving
    /// a node keeps its content. Returns every id archived.
    pub fn archive_items(&mut self, board_id: &str, ids: &[String]) -> Result<Vec<String>> {
        let tx = self
            .conn
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let state = snapshot::load(&tx, board_id, None, true)?.state;
        for (index, id) in ids.iter().enumerate() {
            item_type(&state, index, id)?;
        }
        let archived = with_bound_connectors(&state, ids);
        let at = json!(now_ms());
        let ops: Vec<OpInput> = archived
            .iter()
            .map(|id| OpInput {
                record_id: id.clone(),
                record_type: type_of(&state[id]).to_owned(),
                set: Map::from_iter([("archived_at".to_owned(), at.clone())]),
            })
            .collect();
        write::write_batch(&tx, board_id, &new_id(), &ops, &write::Writer::current())?;
        tx.commit()?;
        Ok(archived)
    }
}

/// State shared while the ops of one create call are built.
struct Build<'a> {
    tx: &'a Transaction<'a>,
    state: &'a State,
    ids: &'a [String],
    z: Option<String>,
    appended: Appended,
}

impl Build<'_> {
    fn op(&mut self, index: usize, item: &NewItem) -> Result<OpInput> {
        let record_type = item.record_type.as_str();
        let new_content = record_type == "node" && !item.fields.contains_key("content_id");
        let own_text = match record_type {
            "shape" => Some("text"),
            "text" => Some("blocks"),
            _ => None,
        };
        if item.text.is_some() && !new_content && own_text.is_none() {
            return Err(invalid(
                index,
                "text",
                "is only for a node with new content, a shape or a text item",
            ));
        }
        let mut set = item.fields.clone();
        if let (Some(field), Some(text)) = (own_text, &item.text) {
            if set.contains_key(field) {
                return Err(invalid(
                    index,
                    "text",
                    format!("is given twice: once as {field} in fields"),
                ));
            }
            let value = match record_type {
                "text" => board_text::blocks_from_plain(text),
                _ => json!(text),
            };
            set.insert(field.to_owned(), value);
        }
        validate::check_new(record_type, &set, new_content).map_err(field_error(index))?;
        for end in ["from", "to"] {
            if let Some(bound) = check_end(self.state, self.ids, index, end, set.get(end))? {
                set.insert(end.to_owned(), bound);
            }
        }
        if record_type == "node" {
            self.node_fields(index, item, &mut set)?;
        }
        if record_type == "shape" {
            shape_defaults(&mut set);
        }
        if record_type == "text" {
            text_defaults(&mut set);
        }
        if !set.contains_key("z") && record_type != "connector" {
            let z = key_between(self.z.as_deref(), None).unwrap_or_else(|| "a0".to_owned());
            set.insert("z".to_owned(), json!(z));
            self.z = Some(z);
        }
        set.insert("type".to_owned(), json!(record_type));
        set.insert("created_at".to_owned(), json!(now_ms()));
        Ok(OpInput {
            record_id: self.ids[index].clone(),
            record_type: record_type.to_owned(),
            set,
        })
    }

    /// A node gets its content (new, or an existing document checked), its default size and mode.
    fn node_fields(
        &mut self,
        index: usize,
        item: &NewItem,
        set: &mut Map<String, Value>,
    ) -> Result<()> {
        let kind = match set.get("content_id").and_then(Value::as_str) {
            Some(content_id) => placeable_kind(self.tx, index, content_id, set.get("kind"))?,
            None => {
                let kind = node_kind(index, set.get("kind"))?;
                let mut content = Content::create(kind, item.text.as_deref().unwrap_or_default())?;
                append_changes(
                    self.tx,
                    content.tracked_mut(),
                    kind.as_str(),
                    &mut self.appended,
                )?;
                set.insert("content_id".to_owned(), json!(content.id()));
                kind
            }
        };
        let (w, h) = kind.default_size();
        set.insert("kind".to_owned(), json!(kind.as_str()));
        set.entry("w").or_insert(json!(w));
        set.entry("h").or_insert(json!(h));
        set.entry("mode").or_insert(json!("minimized"));
        Ok(())
    }
}

/// A new shape takes the default type, and the type's size where `w` and `h` are not given.
fn shape_defaults(set: &mut Map<String, Value>) {
    let name = set
        .entry("shape")
        .or_insert(json!(shapes::DEFAULT_SHAPE))
        .as_str()
        .unwrap_or(shapes::DEFAULT_SHAPE)
        .to_owned();
    let spec = shapes::shape(&name).or_else(|| shapes::shape(shapes::DEFAULT_SHAPE));
    if let Some(spec) = spec {
        set.entry("w").or_insert(json!(spec.width));
        set.entry("h").or_insert(json!(spec.height));
    }
}

/// New text: a given width wraps it; its first box is estimated until the UI measures it.
fn text_defaults(set: &mut Map<String, Value>) {
    if set.contains_key("w") {
        set.entry("wrap").or_insert(json!(true));
    }
    let (w, h) = board_text::estimated_size(set);
    set.entry("w").or_insert(json!(w));
    set.entry("h").or_insert(json!(h));
}

/// The kind of a node whose content Morgan creates: the one named, a document when none is.
fn node_kind(index: usize, kind: Option<&Value>) -> Result<NodeKind> {
    let Some(name) = kind.and_then(Value::as_str) else {
        return Ok(NodeKind::Doc);
    };
    match component(name) {
        Some(spec) if spec.agent_creatable => Ok(spec.kind),
        _ => Err(invalid(index, "kind", format!("{name} cannot be created"))),
    }
}

/// An existing content to place: its content must be shared, not owned by one node (a note lives
/// on one board), and match `kind` when given.
fn placeable_kind(
    tx: &Transaction<'_>,
    index: usize,
    content_id: &str,
    kind: Option<&Value>,
) -> Result<NodeKind> {
    let found: Option<String> = rusqlite::OptionalExtension::optional(tx.query_row(
        "SELECT kind FROM docs WHERE id = ?1",
        [content_id],
        |row| row.get(0),
    ))?;
    let Some(found) = found else {
        return Err(invalid(
            index,
            "content_id",
            format!("{content_id} is not in the store"),
        ));
    };
    let Some(spec) = component(&found).filter(|spec| spec.content != ContentSource::None) else {
        return Err(invalid(
            index,
            "content_id",
            format!("is a {found}, not a document"),
        ));
    };
    if spec.copy == CopyMode::Duplicate {
        return Err(invalid(
            index,
            "content_id",
            format!(
                "is a {0}; a {0} lives on one board and cannot be placed",
                spec.noun
            ),
        ));
    }
    match kind.and_then(Value::as_str) {
        Some(asked) if asked != spec.name => Err(invalid(
            index,
            "content_id",
            format!(
                "is a {}, not a {asked}; leave kind out to place it",
                spec.noun
            ),
        )),
        _ => Ok(spec.kind),
    }
}

/// A connector end bound by `{ "item": n }` becomes `{ "id": <id of item n> }`; an end bound by
/// id must name an active item on the board (or one of this call's items).
fn check_end(
    state: &State,
    ids: &[String],
    index: usize,
    end: &str,
    value: Option<&Value>,
) -> Result<Option<Value>> {
    let Some(value) = value else { return Ok(None) };
    if let Some(item) = value.get("item").and_then(Value::as_u64) {
        let id = usize::try_from(item).ok().and_then(|item| ids.get(item));
        let id =
            id.ok_or_else(|| invalid(index, end, "item index is outside this call's items"))?;
        let mut bound = value.as_object().cloned().unwrap_or_default();
        bound.remove("item");
        bound.insert("id".to_owned(), json!(id));
        return Ok(Some(Value::Object(bound)));
    }
    match value.get("id").and_then(Value::as_str) {
        Some(id) if ids.iter().any(|new| new == id) || is_active(state, id) => Ok(None),
        Some(id) => Err(invalid(
            index,
            end,
            format!("names {id}, which is not an active item on this board"),
        )),
        None => Ok(None),
    }
}

fn is_active(state: &State, id: &str) -> bool {
    state
        .get(id)
        .is_some_and(|record| type_of(record) != "board" && !record.contains_key("archived_at"))
}

fn type_of(record: &Record) -> &str {
    record
        .get("type")
        .and_then(Value::as_str)
        .unwrap_or_default()
}

fn item_type<'a>(state: &'a State, index: usize, id: &str) -> Result<&'a str> {
    match state.get(id).map(type_of) {
        Some("board") | None => Err(invalid(
            index,
            "id",
            format!("{id} is not an item on this board"),
        )),
        Some(record_type) => Ok(record_type),
    }
}

/// The highest `z` on the board, so new items stack on top.
fn top_z(state: &State) -> Option<String> {
    state
        .values()
        .filter_map(|record| record.get("z").and_then(Value::as_str))
        .max()
        .map(str::to_owned)
}

/// The ids plus every active connector bound to one of them, without duplicates.
fn with_bound_connectors(state: &State, ids: &[String]) -> Vec<String> {
    let mut out: Vec<String> = Vec::with_capacity(ids.len());
    for id in ids {
        if !out.contains(id) {
            out.push(id.clone());
        }
    }
    let bound_to = |record: &Record, end: &str| {
        record
            .get(end)
            .and_then(|end| end.get("id"))
            .and_then(Value::as_str)
            .is_some_and(|id| ids.iter().any(|archived| archived == id))
    };
    for (id, record) in state {
        let connector = type_of(record) == "connector" && !record.contains_key("archived_at");
        if connector && (bound_to(record, "from") || bound_to(record, "to")) && !out.contains(id) {
            out.push(id.clone());
        }
    }
    out
}

/// A post-it converted to a document or a todo list: every op-log node placing it becomes a node
/// of `kind`, one batch per board, in the conversion's transaction.
pub(crate) fn promote_on_op_boards(
    tx: &Transaction<'_>,
    content_id: &str,
    kind: crate::board::NodeKind,
) -> Result<()> {
    let boards: Vec<String> = tx
        .prepare(
            "SELECT DISTINCT board_id FROM board_ops
             WHERE record_type = 'node' AND json_extract(\"set\", '$.content_id') = ?1",
        )?
        .query_map([content_id], |row| row.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    for board_id in boards {
        let state = snapshot::load(tx, &board_id, None, true)?.state;
        let ops: Vec<OpInput> = state
            .iter()
            .filter(|(_, record)| {
                record.get("content_id").and_then(Value::as_str) == Some(content_id)
                    && record.get("kind").and_then(Value::as_str) == Some("postit")
            })
            .map(|(id, _)| OpInput {
                record_id: id.clone(),
                record_type: "node".to_owned(),
                set: Map::from_iter([("kind".to_owned(), json!(kind.as_str()))]),
            })
            .collect();
        if !ops.is_empty() {
            write::write_batch(tx, &board_id, &new_id(), &ops, &write::Writer::current())?;
        }
    }
    Ok(())
}
