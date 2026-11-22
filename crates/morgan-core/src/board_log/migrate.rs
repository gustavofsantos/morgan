//! Moving an Automerge board onto the op log (#148): its doc becomes records written as one
//! `import` batch, in one transaction, keeping every id.
//!
//! The raw Automerge maps are read, not `Board::nodes()`: those skip archived nodes, nodes of an
//! unknown kind and connections with an archived end, and the migration keeps all of them. Only
//! fields the op log knows are copied (its writer is strict); anything else stays in the
//! Automerge bytes, which are never deleted.
//!
//! A board is migrated once it has ops: the `import` batch commits with the board's first ops,
//! so a reader sees either the Automerge board or the whole op-log board, never part of it. The
//! board's `docs` row and change rows stay; `append_changes` refuses to write them again.

use automerge::{AutoCommit, ObjId, ObjType, ROOT, ReadDoc, ScalarValue, Value as AmValue};
use rusqlite::{Transaction, TransactionBehavior};
use serde_json::{Map, Number, Value};

use super::OpInput;
use super::resolve::field_is_known;
use super::write::{self, Writer};
use crate::board::{map_at, new_id};
use crate::{Error, Result, Store, replay_doc};

/// Fields that hold a time in ms: Automerge may store them as floats, the op log as integers.
const TIME_FIELDS: &[&str] = &["created_at", "archived_at"];

impl Store {
    /// Moves one Automerge board onto the op log. Returns `false` when the board already has
    /// ops (it was migrated before), so running it twice does nothing.
    pub fn migrate_board(&mut self, board_id: &str) -> Result<bool> {
        let _span = tracing::info_span!("core.migrate_board", board_id).entered();
        let tx = self
            .conn
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let migrated = migrate_board_in(&tx, board_id)?;
        tx.commit()?;
        Ok(migrated)
    }

    /// Moves every Automerge board onto the op log, one transaction per board. Returns how many
    /// boards this call migrated. The cutover (#178) calls it when the store opens.
    pub fn migrate_all_boards(&mut self) -> Result<usize> {
        let ids: Vec<String> = {
            let mut statement = self.conn.prepare(
                "SELECT id FROM docs WHERE kind = 'board'
                   AND NOT EXISTS (SELECT 1 FROM board_ops WHERE board_id = docs.id)
                 ORDER BY id",
            )?;
            statement
                .query_map([], |row| row.get(0))?
                .collect::<std::result::Result<_, _>>()?
        };
        let mut migrated = 0;
        for id in ids {
            migrated += usize::from(self.migrate_board(&id)?);
        }
        Ok(migrated)
    }
}

/// Migrates one board inside the caller's IMMEDIATE transaction. The "already migrated" check
/// runs inside it, so two processes migrating at once write one `import` batch.
pub(crate) fn migrate_board_in(tx: &Transaction<'_>, board_id: &str) -> Result<bool> {
    let is_board: bool = tx.query_row(
        "SELECT EXISTS (SELECT 1 FROM docs WHERE id = ?1 AND kind = 'board')",
        [board_id],
        |row| row.get(0),
    )?;
    if !is_board {
        return Err(Error::DocMissing(board_id.to_owned()));
    }
    if write::has_ops(tx, board_id)? {
        return Ok(false);
    }
    let doc = replay_doc(tx, board_id)?;
    let ops = board_ops(&doc, board_id);
    write::append_batch(tx, board_id, &new_id(), &ops, &Writer::import())?;
    Ok(true)
}

/// The import batch: the `board` record, then every node, then every connection.
fn board_ops(doc: &AutoCommit, board_id: &str) -> Vec<OpInput> {
    let mut ops = vec![board_record(doc, board_id)];
    for (id, set) in entries(doc, "nodes", "node") {
        ops.push(op(id, "node", set));
    }
    for (id, set) in entries(doc, "connections", "connector") {
        ops.push(op(id, "connector", connector_fields(set)));
    }
    ops
}

fn op(record_id: String, record_type: &str, mut set: Map<String, Value>) -> OpInput {
    set.insert("type".to_owned(), Value::String(record_type.to_owned()));
    OpInput {
        record_id,
        record_type: record_type.to_owned(),
        set,
    }
}

/// Title, pin and archive from `meta`; `tag_ids` from the root, as stored (merges unresolved).
fn board_record(doc: &AutoCommit, board_id: &str) -> OpInput {
    let mut set = map_at(doc, &ROOT, "meta")
        .map(|meta| known_fields(doc, &meta, "board"))
        .unwrap_or_default();
    if let Ok(Some((AmValue::Object(ObjType::List), list))) = doc.get(ROOT, "tag_ids")
        && let Some(tags) = to_json(doc, AmValue::Object(ObjType::List), &list)
    {
        set.insert("tag_ids".to_owned(), tags);
    }
    op(board_id.to_owned(), "board", set)
}

/// Every entry of a root map (`nodes`, `connections`), archived ones included, by id.
fn entries(doc: &AutoCommit, key: &str, record_type: &str) -> Vec<(String, Map<String, Value>)> {
    let Ok(map) = map_at(doc, &ROOT, key) else {
        return Vec::new();
    };
    doc.map_range(&map, ..)
        .filter(|item| matches!(item.value, automerge::ValueRef::Object(ObjType::Map)))
        .map(|item| {
            let fields = raw_fields(doc, &item.id(), record_type);
            (item.key.into_owned(), fields)
        })
        .collect()
}

/// A connection's `from_node` and `to_node` become ends bound by id.
fn connector_fields(mut set: Map<String, Value>) -> Map<String, Value> {
    for (raw, end) in [("from_node", "from"), ("to_node", "to")] {
        if let Some(Value::String(id)) = set.remove(raw) {
            set.insert(end.to_owned(), serde_json::json!({ "id": id }));
        }
    }
    set
}

/// The fields of one entry that the op log knows on `record_type`, plus a connection's ends.
fn raw_fields(doc: &AutoCommit, obj: &ObjId, record_type: &str) -> Map<String, Value> {
    let mut set = known_fields(doc, obj, record_type);
    if record_type == "connector" {
        for key in ["from_node", "to_node"] {
            if let Some(value) = read_json(doc, obj, key) {
                set.insert(key.to_owned(), value);
            }
        }
    }
    set
}

fn known_fields(doc: &AutoCommit, obj: &ObjId, record_type: &str) -> Map<String, Value> {
    doc.keys(obj)
        .filter(|key| key != "type" && field_is_known(record_type, key))
        .filter_map(|key| {
            let value = read_json(doc, obj, &key)?;
            Some((key.clone(), normalize(&key, value)))
        })
        .collect()
}

/// Times as integer ms.
fn normalize(key: &str, value: Value) -> Value {
    match value.as_f64() {
        Some(ms) if TIME_FIELDS.contains(&key) && !value.is_i64() => Value::from(ms as i64),
        _ => value,
    }
}

fn read_json(doc: &AutoCommit, obj: &ObjId, key: &str) -> Option<Value> {
    let (value, id) = doc.get(obj, key).ok()??;
    to_json(doc, value, &id)
}

/// An Automerge value as JSON: Text as a string, maps and lists recursively. `None` for a null
/// or a value JSON cannot hold, so the field is left out.
fn to_json(doc: &AutoCommit, value: AmValue<'_>, id: &ObjId) -> Option<Value> {
    match value {
        AmValue::Scalar(scalar) => scalar_json(scalar.as_ref()),
        AmValue::Object(ObjType::Text) => doc.text(id).ok().map(Value::String),
        AmValue::Object(ObjType::Map | ObjType::Table) => Some(Value::Object(
            doc.keys(id)
                .filter_map(|key| Some((key.clone(), read_json(doc, id, &key)?)))
                .collect(),
        )),
        AmValue::Object(ObjType::List) => Some(Value::Array(
            (0..doc.length(id))
                .filter_map(|index| {
                    let (value, child) = doc.get(id, index).ok()??;
                    to_json(doc, value, &child)
                })
                .collect(),
        )),
    }
}

fn scalar_json(scalar: &ScalarValue) -> Option<Value> {
    match scalar {
        ScalarValue::Str(text) => Some(Value::String(text.to_string())),
        ScalarValue::Int(value) | ScalarValue::Timestamp(value) => Some(Value::from(*value)),
        ScalarValue::Uint(value) => Some(Value::from(*value)),
        ScalarValue::F64(value) => Number::from_f64(*value).map(Value::Number),
        ScalarValue::Boolean(value) => Some(Value::Bool(*value)),
        _ => None,
    }
}

/// Moves every Automerge board onto the op log inside the caller's transaction: the schema
/// migration of the cutover (#178), so the version bump and the boards move together.
pub(crate) fn migrate_all_in(tx: &Transaction<'_>) -> Result<usize> {
    let ids: Vec<String> = tx
        .prepare(
            "SELECT id FROM docs WHERE kind = 'board'
               AND NOT EXISTS (SELECT 1 FROM board_ops WHERE board_id = docs.id)
             ORDER BY id",
        )?
        .query_map([], |row| row.get(0))?
        .collect::<std::result::Result<_, _>>()?;
    let mut migrated = 0;
    for id in ids {
        migrated += usize::from(migrate_board_in(tx, &id)?);
    }
    Ok(migrated)
}
