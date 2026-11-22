//! Board management for boards whose records live in the op log (#178): create, summarize,
//! rename, pin, archive, duplicate, place content or a session, and the Removed list.
//!
//! `boards.rs` and `removal.rs` call these for an op-log board and keep their Automerge code for
//! boards that were never migrated (older stores, and tests of the old path). A board on the op
//! log keeps a `docs` row (`kind = 'board'`, no change rows) so every board is listed in one place.

use std::collections::HashMap;

use rusqlite::{Connection, OptionalExtension, Transaction, TransactionBehavior, params};
use serde_json::{Map, Value, json};

use super::resolve::{Record, State};
use super::{OpInput, snapshot, write};
use crate::board::{Content, NodeKind, clean_title, new_id, now_ms};
use crate::boards::{BoardSummary, PlacedNode};
use crate::fractional::key_between;
use crate::{Appended, Result, Store, append_changes};

/// Gap between a placed node and the rightmost node already on the board.
const PLACE_GAP: f64 = 40.0;

fn obj(pairs: &[(&str, Value)]) -> Map<String, Value> {
    pairs
        .iter()
        .map(|(k, v)| ((*k).to_owned(), v.clone()))
        .collect()
}

fn str_of<'a>(record: &'a Record, field: &str) -> Option<&'a str> {
    record.get(field).and_then(Value::as_str)
}

fn is_active(record: &Record) -> bool {
    !record.contains_key("archived_at")
}

pub(crate) fn active_nodes(state: &State) -> impl Iterator<Item = (&String, &Record)> {
    state
        .iter()
        .filter(|(_, record)| str_of(record, "type") == Some("node") && is_active(record))
}

fn write(tx: &Transaction<'_>, board_id: &str, ops: &[OpInput]) -> Result<()> {
    write::write_batch(tx, board_id, &new_id(), ops, &write::Writer::current())?;
    Ok(())
}

fn load(conn: &Connection, board_id: &str) -> Result<State> {
    Ok(snapshot::load(conn, board_id, None, true)?.state)
}

/// Writes a new board's record and its `docs` row, in the caller's transaction.
pub(crate) fn create_in(tx: &Transaction<'_>, title: &str, tag_ids: Value) -> Result<String> {
    let board_id = new_id();
    let set = obj(&[
        ("type", json!("board")),
        ("title", json!(clean_title(title)?)),
        ("pinned", json!(false)),
        ("tag_ids", tag_ids),
    ]);
    let op = OpInput {
        record_id: board_id.clone(),
        record_type: "board".to_owned(),
        set,
    };
    write::append_batch(tx, &board_id, &new_id(), &[op], &write::Writer::current())?;
    tx.execute(
        "INSERT INTO docs (id, kind) VALUES (?1, 'board')",
        [&board_id],
    )?;
    Ok(board_id)
}

/// Right of the rightmost node, level with the topmost; the origin on an empty board.
fn free_spot(state: &State) -> (f64, f64) {
    let num = |record: &Record, field: &str| record.get(field).and_then(Value::as_f64);
    let nodes: Vec<&Record> = active_nodes(state).map(|(_, record)| record).collect();
    let right = nodes
        .iter()
        .filter_map(|r| Some(num(r, "x")? + num(r, "w")?))
        .reduce(f64::max);
    let top = nodes.iter().filter_map(|r| num(r, "y")).reduce(f64::min);
    match (right, top) {
        (Some(right), Some(top)) => (right + PLACE_GAP, top),
        _ => (0.0, 0.0),
    }
}

fn top_z(state: &State) -> Option<String> {
    state
        .values()
        .filter_map(|r| str_of(r, "z"))
        .max()
        .map(str::to_owned)
}

/// A node record placing `content_id` of `kind` at `(x, y)` on top of the board.
pub(crate) fn node_op(state: &State, kind: NodeKind, content_id: &str, at: (f64, f64)) -> OpInput {
    let (w, h) = kind.default_size();
    let z = key_between(top_z(state).as_deref(), None).unwrap_or_else(|| "a0".to_owned());
    OpInput {
        record_id: new_id(),
        record_type: "node".to_owned(),
        set: obj(&[
            ("type", json!("node")),
            ("kind", json!(kind.as_str())),
            ("content_id", json!(content_id)),
            ("x", json!(at.0)),
            ("y", json!(at.1)),
            ("w", json!(w)),
            ("h", json!(h)),
            ("z", json!(z)),
            ("mode", json!("minimized")),
            ("created_at", json!(now_ms())),
        ]),
    }
}

impl Store {
    /// Creates the first board on the op log, seeded with a document and a post-it, and makes it
    /// the launch board. Returns its id.
    pub(crate) fn create_default_op_board(&mut self) -> Result<String> {
        let tx = self
            .conn
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let board_id = create_in(&tx, crate::DEFAULT_BOARD_TITLE, json!([]))?;
        let mut state = State::new();
        let mut ops = Vec::new();
        for (kind, text, at) in [
            (NodeKind::Doc, crate::SEED_DOC_TITLE, (0.0, 0.0)),
            (NodeKind::PostIt, crate::SEED_POSTIT_TEXT, (340.0, 40.0)),
        ] {
            let mut content = Content::create(kind, text)?;
            append_changes(
                &tx,
                content.tracked_mut(),
                kind.as_str(),
                &mut Appended::default(),
            )?;
            let op = node_op(&state, kind, content.id(), at);
            super::resolve::apply(&mut state, &op.record_id, "node", &op.set);
            ops.push(op);
        }
        write(&tx, &board_id, &ops)?;
        set_default(&tx, crate::DEFAULT_BOARD_KEY, &board_id)?;
        tx.commit()?;
        Ok(board_id)
    }

    /// Creates an empty board on the op log and returns its id.
    pub fn create_op_board(&mut self, title: &str) -> Result<String> {
        let tx = self
            .conn
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let board_id = create_in(&tx, title, json!([]))?;
        tx.commit()?;
        Ok(board_id)
    }

    pub(crate) fn op_board_summary(&self, board_id: &str) -> Result<BoardSummary> {
        let state = load(&self.conn, board_id)?;
        let record = state.get(board_id).cloned().unwrap_or_default();
        let updated_at: Option<i64> = self
            .conn
            .query_row(
                "SELECT MAX(ts) FROM board_ops WHERE board_id = ?1",
                [board_id],
                |row| row.get(0),
            )
            .optional()?
            .flatten();
        Ok(BoardSummary {
            id: board_id.to_owned(),
            title: str_of(&record, "title").unwrap_or_default().to_owned(),
            pinned: record
                .get("pinned")
                .and_then(Value::as_bool)
                .unwrap_or(false),
            archived_at: record.get("archived_at").and_then(Value::as_i64),
            node_count: active_nodes(&state).count(),
            updated_at: updated_at.unwrap_or(0),
        })
    }

    /// Sets one field of the board's own record (title, pinned, archived_at), skipping a no-op.
    pub(crate) fn op_set_board_field(
        &mut self,
        board_id: &str,
        field: &str,
        value: Value,
    ) -> Result<()> {
        let tx = self
            .conn
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let state = load(&tx, board_id)?;
        let current = state.get(board_id).and_then(|record| record.get(field));
        if current.unwrap_or(&Value::Null) != &value {
            let op = OpInput {
                record_id: board_id.to_owned(),
                record_type: "board".to_owned(),
                set: obj(&[(field, value)]),
            };
            write(&tx, board_id, &[op])?;
        }
        tx.commit()?;
        Ok(())
    }

    /// Places a document or a session on an op-log board as a new node.
    pub(crate) fn op_place(
        &mut self,
        board_id: &str,
        kind: NodeKind,
        content_id: &str,
        at: Option<(f64, f64)>,
    ) -> Result<PlacedNode> {
        let tx = self
            .conn
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let state = load(&tx, board_id)?;
        let at = at.unwrap_or_else(|| free_spot(&state));
        let op = node_op(&state, kind, content_id, at);
        let node_id = op.record_id.clone();
        write(&tx, board_id, &[op])?;
        tx.commit()?;
        Ok(PlacedNode {
            board_id: board_id.to_owned(),
            node_id,
            content_id: content_id.to_owned(),
            kind,
            x: at.0,
            y: at.1,
        })
    }

    /// Copies an op-log board: new ids for every active item, notes copied, documents shared,
    /// connector ends and parents remapped. Returns the copy's summary.
    pub(crate) fn op_duplicate_board(&mut self, board_id: &str) -> Result<BoardSummary> {
        let tx = self
            .conn
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let state = load(&tx, board_id)?;
        let source = state.get(board_id).cloned().unwrap_or_default();
        let title = format!("{} copy", str_of(&source, "title").unwrap_or_default());
        let tags = source.get("tag_ids").cloned().unwrap_or_else(|| json!([]));
        let copy_id = create_in(&tx, &title, tags)?;
        let ops = super::duplicate::copy_items(&tx, &state, board_id)?;
        if !ops.is_empty() {
            write(&tx, &copy_id, &ops)?;
        }
        tx.commit()?;
        self.op_board_summary(&copy_id)
    }

    /// Whether `content_id` has an active node on the op-log board.
    pub(crate) fn op_board_places(&self, board_id: &str, content_id: &str) -> Result<bool> {
        let state = load(&self.conn, board_id)?;
        Ok(
            active_nodes(&state)
                .any(|(_, record)| str_of(record, "content_id") == Some(content_id)),
        )
    }

    /// Clears a removed node's `archived_at`. Returns the node's kind and content id.
    pub(crate) fn op_unarchive_node(
        tx: &Transaction<'_>,
        board_id: &str,
        node_id: &str,
    ) -> Result<(String, String)> {
        let state = load(tx, board_id)?;
        let record = state
            .get(node_id)
            .filter(|record| str_of(record, "type") == Some("node") && !is_active(record))
            .ok_or_else(|| {
                crate::Error::InvalidBoardEdit(format!("node {node_id} is not removed"))
            })?;
        let found = (
            str_of(record, "kind").unwrap_or_default().to_owned(),
            str_of(record, "content_id").unwrap_or_default().to_owned(),
        );
        let op = OpInput {
            record_id: node_id.to_owned(),
            record_type: "node".to_owned(),
            set: obj(&[("archived_at", Value::Null)]),
        };
        write(tx, board_id, &[op])?;
        Ok(found)
    }

    /// The removed nodes of an op-log board as `(node id, kind, content id, removed at)`, for
    /// contents not back on the board through another node.
    pub(crate) fn op_removed_nodes(
        &self,
        board_id: &str,
    ) -> Result<Vec<(String, String, String, i64)>> {
        let state = load(&self.conn, board_id)?;
        let active: std::collections::HashSet<&str> = active_nodes(&state)
            .filter_map(|(_, record)| str_of(record, "content_id"))
            .collect();
        Ok(state
            .iter()
            .filter(|(_, record)| str_of(record, "type") == Some("node"))
            .filter_map(|(id, record)| {
                let removed_at = record.get("archived_at")?.as_i64()?;
                let content_id = str_of(record, "content_id")?;
                (!active.contains(content_id)).then(|| {
                    (
                        id.clone(),
                        str_of(record, "kind").unwrap_or_default().to_owned(),
                        content_id.to_owned(),
                        removed_at,
                    )
                })
            })
            .collect())
    }
}

/// Sets the launch board in `meta`.
pub(crate) fn set_default(tx: &Transaction<'_>, key: &str, board_id: &str) -> Result<()> {
    tx.execute(
        "INSERT INTO meta (key, value) VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
        params![key, board_id],
    )?;
    Ok(())
}

/// Old id to new id, for remapping references inside a copied board.
pub(crate) type IdMap = HashMap<String, String>;
