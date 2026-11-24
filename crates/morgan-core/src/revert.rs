//! Reverting one agent turn without losing later edits (docs/spikes/43-revert-agent-turn.md).
//!
//! The turn's changes are found by their message (`session:<id> turn:<n>`). Each one is diffed
//! against its own `deps`, which gives exactly the keys it wrote; a range diff of the turn's heads
//! would also undo a person's edit that merged in meanwhile. For every key the agent wrote:
//!
//! - the key still holds the agent's value: put the value from before the turn back;
//! - the key already holds the value from before: nothing to do (the turn was reverted);
//! - anything else: a person or another peer wrote it since. The whole block, node or connection
//!   is skipped and reported; a later edit is never overwritten.
//!
//! A block, node or connection the turn created is archived, never deleted. The revert is one
//! ordinary change per doc (message `revert session:<id> turn:<n>`), so it syncs and can be
//! undone like any edit.
//!
//! Op-log boards are reverted from the turn's own ops (`board_log::revert`), in the same
//! transaction. A board that moved to the op log after the turn is reported, not written.

use std::collections::{BTreeMap, BTreeSet};

use automerge::transaction::{CommitOptions, Transactable};
use automerge::{
    AutoCommit, ChangeHash, ObjId, ObjType, PatchAction, Prop, ROOT, ReadDoc, ScalarValue, Value,
};
use rusqlite::TransactionBehavior;
use serde::Serialize;

use crate::attribution::turn_message;
use crate::board::{TrackedDoc, now_ms};
use crate::{Appended, Error, Result, Store, append_changes, replay_doc};

type Path = Vec<String>;

/// One block, todo item, node, connection or doc-level field the revert put back.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct RevertedItem {
    pub doc_id: String,
    /// `block`, `item` (a todo list's), `node`, `connection` or `doc` (the content's own fields, such as its title).
    pub target: String,
    pub target_id: String,
}

/// An item the revert left alone, with the reason.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct SkippedItem {
    pub doc_id: String,
    pub target: String,
    pub target_id: String,
    pub reason: String,
}

/// What reverting a turn did.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct TurnRevert {
    pub session_id: String,
    pub turn: i64,
    pub reverted: Vec<RevertedItem>,
    pub skipped: Vec<SkippedItem>,
}

/// A value at a path, as far as revert needs to compare and restore it.
#[derive(Clone, Debug, PartialEq)]
enum Val {
    Absent,
    Scalar(ScalarValue),
    Text(String),
    /// A map or list; compared by identity and not restorable.
    Object(ObjId),
}

/// The first `deps` and the last hash of the turn's changes that wrote a path.
struct Span {
    first_deps: Vec<ChangeHash>,
    last: ChangeHash,
}

enum Plan {
    Restore(Path, Val),
    Archive(Path),
}

const COLLECTIONS: [&str; 4] = ["blocks", "nodes", "connections", "items"];

fn target_of(path: &[String]) -> (String, String) {
    match path {
        [collection, id, ..] if COLLECTIONS.contains(&collection.as_str()) => {
            (collection.trim_end_matches('s').to_owned(), id.clone())
        }
        _ => ("doc".to_owned(), String::new()),
    }
}

/// The keys one change wrote, as paths from the root.
fn written_paths(doc: &mut AutoCommit, deps: &[ChangeHash], hash: ChangeHash) -> BTreeSet<Path> {
    let mut out = BTreeSet::new();
    for patch in doc.diff(deps, &[hash]) {
        let mut path = Path::new();
        for (_, prop) in &patch.path {
            match prop {
                Prop::Map(key) => path.push(key.clone()),
                Prop::Seq(_) => break,
            }
        }
        match &patch.action {
            PatchAction::PutMap { key, .. } | PatchAction::DeleteMap { key } => {
                path.push(key.clone());
            }
            _ => {}
        }
        if !path.is_empty() {
            out.insert(path);
        }
    }
    out
}

fn read(doc: &AutoCommit, heads: Option<&[ChangeHash]>, path: &[String]) -> Val {
    let mut obj = ROOT;
    for (index, key) in path.iter().enumerate() {
        let found = match heads {
            Some(heads) => doc.get_at(&obj, key.as_str(), heads),
            None => doc.get(&obj, key.as_str()),
        };
        let Ok(Some((value, id))) = found else {
            return Val::Absent;
        };
        if index + 1 < path.len() {
            if !matches!(value, Value::Object(_)) {
                return Val::Absent;
            }
            obj = id;
            continue;
        }
        return match value {
            Value::Scalar(scalar) => Val::Scalar(scalar.into_owned()),
            Value::Object(ObjType::Text) => Val::Text(
                match heads {
                    Some(heads) => doc.text_at(&id, heads),
                    None => doc.text(&id),
                }
                .unwrap_or_default(),
            ),
            Value::Object(_) => Val::Object(id),
        };
    }
    Val::Absent
}

/// The current object at `path`, if every step is an object.
fn object_at(doc: &AutoCommit, path: &[String]) -> Option<ObjId> {
    let mut obj = ROOT;
    for key in path {
        match doc.get(&obj, key.as_str()).ok()?? {
            (Value::Object(_), id) => obj = id,
            _ => return None,
        }
    }
    Some(obj)
}

fn skipped(doc_id: &str, target: &(String, String), reason: &str) -> SkippedItem {
    SkippedItem {
        doc_id: doc_id.to_owned(),
        target: target.0.clone(),
        target_id: target.1.clone(),
        reason: reason.to_owned(),
    }
}

const EDITED_SINCE: &str = "edited after the agent changed it";

/// Decides, for one doc, what to put back. Pure reads; `apply` does the writes.
#[expect(
    clippy::cognitive_complexity,
    clippy::too_many_lines,
    reason = "legacy: over the complexity limit; shrink it, never grow it"
)]
fn plan_doc(
    doc: &mut AutoCommit,
    doc_id: &str,
    message: &str,
    report: &mut TurnRevert,
) -> BTreeMap<(String, String), Vec<Plan>> {
    let mut spans: BTreeMap<Path, Span> = BTreeMap::new();
    for change in doc.get_changes(&[]) {
        if change.message() != Some(message) {
            continue;
        }
        let (hash, deps) = (change.hash(), change.deps().to_vec());
        for path in written_paths(doc, &deps, hash) {
            spans
                .entry(path)
                .and_modify(|span| span.last = hash)
                .or_insert(Span {
                    first_deps: deps.clone(),
                    last: hash,
                });
        }
    }
    // Targets the turn created: archived as a whole.
    let created: BTreeSet<(String, String)> = spans
        .iter()
        .filter(|(path, span)| {
            path.len() == 2
                && COLLECTIONS.contains(&path[0].as_str())
                && read(doc, Some(&span.first_deps), path) == Val::Absent
                && read(doc, Some(&[span.last]), path) != Val::Absent
        })
        .map(|(path, _)| target_of(path))
        .collect();

    let mut by_target: BTreeMap<(String, String), Vec<(Path, Span)>> = BTreeMap::new();
    for (path, span) in spans {
        by_target
            .entry(target_of(&path))
            .or_default()
            .push((path, span));
    }

    let mut plans = BTreeMap::new();
    for (target, paths) in by_target {
        let is_created = created.contains(&target);
        let mut plan = Vec::new();
        let mut conflict: Option<&str> = None;
        for (path, span) in &paths {
            let before = read(doc, Some(&span.first_deps), path);
            let agent = read(doc, Some(&[span.last]), path);
            let current = read(doc, None, path);
            if is_created {
                // Anything a person changed inside what the agent made keeps it on the board.
                if current != agent && current != Val::Absent {
                    conflict = Some(EDITED_SINCE);
                }
                continue;
            }
            if before == agent || current == before {
                continue;
            }
            if current != agent {
                conflict = Some(EDITED_SINCE);
            } else if matches!(before, Val::Object(_)) || matches!(agent, Val::Object(_)) {
                conflict = Some("cannot be restored");
            } else {
                plan.push(Plan::Restore(path.clone(), before));
            }
        }
        if let Some(reason) = conflict {
            report.skipped.push(skipped(doc_id, &target, reason));
            continue;
        }
        if is_created {
            let entry: Path = paths[0].0.iter().take(2).cloned().collect();
            let archived = !matches!(
                read(
                    doc,
                    None,
                    &[entry.clone(), vec!["archived_at".to_owned()]].concat()
                ),
                Val::Absent | Val::Scalar(ScalarValue::Null)
            );
            if read(doc, None, &entry) != Val::Absent && !archived {
                plan.push(Plan::Archive(entry));
            }
        }
        if !plan.is_empty() {
            plans.insert(target, plan);
        }
    }
    plans
}

/// Writes the plans; a plan whose parent object vanished is reported as skipped instead.
#[expect(
    clippy::excessive_nesting,
    reason = "legacy: over the complexity limit; shrink it, never grow it"
)]
fn apply(
    doc: &mut AutoCommit,
    doc_id: &str,
    plans: BTreeMap<(String, String), Vec<Plan>>,
    report: &mut TurnRevert,
) -> Result<bool> {
    let mut wrote = false;
    for (target, plan) in plans {
        let mut parents = Vec::new();
        for step in &plan {
            let path = match step {
                Plan::Restore(path, _) | Plan::Archive(path) => path,
            };
            match object_at(doc, &path[..path.len() - 1]) {
                Some(parent) => parents.push(parent),
                None => break,
            }
        }
        if parents.len() != plan.len() {
            report
                .skipped
                .push(skipped(doc_id, &target, "no longer on the board"));
            continue;
        }
        for (step, parent) in plan.into_iter().zip(parents) {
            match step {
                Plan::Archive(path) => {
                    let key = path.last().expect("entry paths are not empty");
                    if let Some((Value::Object(_), entry)) = doc.get(&parent, key.as_str())? {
                        doc.put(&entry, "archived_at", now_ms())?;
                    }
                }
                Plan::Restore(path, before) => {
                    let key = path.last().expect("restored paths are not empty").as_str();
                    match before {
                        Val::Absent => {
                            if doc.get(&parent, key)?.is_some() {
                                doc.delete(&parent, key)?;
                            }
                        }
                        Val::Scalar(value) => doc.put(&parent, key, value)?,
                        Val::Text(text) => match doc.get(&parent, key)? {
                            Some((Value::Object(ObjType::Text), obj)) => {
                                doc.update_text(&obj, &text)?;
                            }
                            _ => {
                                let obj = doc.put_object(&parent, key, ObjType::Text)?;
                                doc.splice_text(&obj, 0, 0, &text)?;
                            }
                        },
                        Val::Object(_) => unreachable!("planning skips nested objects"),
                    }
                }
            }
        }
        wrote = true;
        report.reverted.push(RevertedItem {
            doc_id: doc_id.to_owned(),
            target: target.0,
            target_id: target.1,
        });
    }
    Ok(wrote)
}

impl Store {
    /// Undoes what one agent turn changed, keeping every later edit. Items someone edited since
    /// are skipped and reported. Running it again changes nothing.
    pub fn revert_turn(&mut self, session_id: &str, turn: i64) -> Result<TurnRevert> {
        let recorded = self.turn_heads(session_id, turn)?;
        let message = turn_message(session_id, turn);
        let wrote_board_ops: bool = self.conn.query_row(
            "SELECT EXISTS (SELECT 1 FROM board_ops WHERE message = ?1)",
            [&message],
            |row| row.get(0),
        )?;
        if recorded.is_empty() && !wrote_board_ops {
            return Err(Error::InvalidBoardEdit(format!(
                "turn {turn} of session {session_id} changed nothing, so there is nothing to revert"
            )));
        }
        let revert_message = format!("revert {message}");
        let mut report = TurnRevert {
            session_id: session_id.to_owned(),
            turn,
            reverted: Vec::new(),
            skipped: Vec::new(),
        };
        let tx = self
            .conn
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let mut appended = Appended::default();
        for doc_heads in recorded {
            // A doc the turn created has nothing to go back to; its node is what gets archived.
            if doc_heads.heads_before.is_empty() {
                continue;
            }
            let kind: String = tx.query_row(
                "SELECT kind FROM docs WHERE id = ?1",
                [&doc_heads.doc_id],
                |row| row.get(0),
            )?;
            if kind == "board" && crate::board_log::write::has_ops(&tx, &doc_heads.doc_id)? {
                report.skipped.push(moved_to_op_log(&doc_heads.doc_id));
                continue;
            }
            let mut tracked = TrackedDoc::loaded(
                doc_heads.doc_id.clone(),
                replay_doc(&tx, &doc_heads.doc_id)?,
            );
            let plans = plan_doc(tracked.doc_mut(), &doc_heads.doc_id, &message, &mut report);
            if apply(tracked.doc_mut(), &doc_heads.doc_id, plans, &mut report)? {
                tracked.doc_mut().commit_with(
                    CommitOptions::default()
                        .with_time(now_ms())
                        .with_message(revert_message.clone()),
                );
                append_changes(&tx, &mut tracked, &kind, &mut appended)?;
            }
        }
        crate::board_log::revert::revert_boards(&tx, &message, &revert_message, &mut report)?;
        tx.commit()?;
        self.catch_up_index()?;
        Ok(report)
    }
}

/// An old turn on a board that has since moved to the op log: its Automerge doc is no longer
/// written, so that part of the turn is left and reported.
fn moved_to_op_log(board_id: &str) -> SkippedItem {
    SkippedItem {
        doc_id: board_id.to_owned(),
        target: "doc".to_owned(),
        target_id: String::new(),
        reason: "the board moved to the op log after this turn".to_owned(),
    }
}
