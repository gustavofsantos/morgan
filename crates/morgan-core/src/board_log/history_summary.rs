//! The one-line summary of a history batch, without its writer: "moved 12 items", "added 4
//! shapes", "renamed the board to “Summer sale launch”". Read from the batch's ops alone (each op
//! carries its `prev`), plus the current state to name the kind of a node the batch did not create.

use std::collections::{BTreeMap, BTreeSet};

use serde_json::Value;

use super::BoardOp;
use super::resolve::State;

/// The message of a batch that restores an earlier version (`restore seq:<n>`).
pub(crate) const RESTORE_PREFIX: &str = "restore seq:";
const REVERT_PREFIX: &str = "revert ";

/// What a batch did to one record.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
enum Action {
    Added,
    Removed,
    Restored,
    Moved,
    Resized,
    Edited,
}

impl Action {
    fn verb(self) -> &'static str {
        match self {
            Self::Added => "added",
            Self::Removed => "removed",
            Self::Restored => "restored",
            Self::Moved => "moved",
            Self::Resized => "resized",
            Self::Edited => "edited",
        }
    }
}

/// One record a batch touched: its type, the node kind when known, and every field it set.
struct Touched {
    record_type: String,
    kind: Option<String>,
    created: bool,
    archived: Option<bool>,
    fields: BTreeSet<String>,
}

pub(crate) fn summarize(ops: &[BoardOp], state: &State) -> String {
    if let Some(special) = by_message(ops[0].message.as_deref()) {
        return special;
    }
    let mut records = touched(ops, state);
    let board = take_board(&mut records);
    if records.is_empty() {
        return board.map_or_else(
            || "changed the board".to_owned(),
            |b| board_summary(&b, ops),
        );
    }
    items_summary(&records)
}

fn by_message(message: Option<&str>) -> Option<String> {
    let message = message?;
    if message == super::write::IMPORT_MESSAGE {
        return Some("imported the board".to_owned());
    }
    if message.starts_with(RESTORE_PREFIX) {
        return Some("restored an earlier version".to_owned());
    }
    message
        .starts_with(REVERT_PREFIX)
        .then(|| "reverted an agent turn".to_owned())
}

fn take_board(records: &mut BTreeMap<String, Touched>) -> Option<Touched> {
    let id = records
        .iter()
        .find(|(_, r)| r.record_type == "board")
        .map(|(id, _)| id.clone())?;
    records.remove(&id)
}

fn touched(ops: &[BoardOp], state: &State) -> BTreeMap<String, Touched> {
    let mut records: BTreeMap<String, Touched> = BTreeMap::new();
    for op in ops {
        let record = records
            .entry(op.record_id.clone())
            .or_insert_with(|| Touched {
                record_type: op.record_type.clone(),
                kind: current_kind(state, &op.record_id),
                created: false,
                archived: None,
                fields: BTreeSet::new(),
            });
        if op.set.contains_key("type") && op.prev.get("type").is_none_or(Value::is_null) {
            record.created = true;
        }
        if let Some(kind) = op.set.get("kind").and_then(Value::as_str) {
            record.kind = Some(kind.to_owned());
        }
        if let Some(archived) = op.set.get("archived_at") {
            record.archived = Some(!archived.is_null());
        }
        record.fields.extend(op.set.keys().cloned());
    }
    records
}

fn current_kind(state: &State, record_id: &str) -> Option<String> {
    state
        .get(record_id)
        .and_then(|r| r.get("kind"))
        .and_then(Value::as_str)
        .map(str::to_owned)
}

fn action(record: &Touched) -> Action {
    if record.created {
        return Action::Added;
    }
    match record.archived {
        Some(true) => return Action::Removed,
        Some(false) => return Action::Restored,
        None => {}
    }
    let geometry = |fields: &[&str]| record.fields.iter().all(|f| fields.contains(&f.as_str()));
    if geometry(&["x", "y", "parent"]) {
        Action::Moved
    } else if geometry(&["x", "y", "w", "h", "rotation"]) {
        Action::Resized
    } else {
        Action::Edited
    }
}

fn items_summary(records: &BTreeMap<String, Touched>) -> String {
    let actions: BTreeSet<Action> = records.values().map(action).collect();
    let count = records.len();
    let noun = noun(records.values(), count);
    match actions.iter().next() {
        Some(action) if actions.len() == 1 => format!("{} {count} {noun}", action.verb()),
        _ => format!("changed {count} {noun}"),
    }
}

/// The plural (or singular) name of the records, when they are all one kind; "items" otherwise.
fn noun<'r>(records: impl Iterator<Item = &'r Touched>, count: usize) -> &'static str {
    let names: BTreeSet<(&str, &str)> = records.map(name).collect();
    let (one, many) = match names.iter().next() {
        Some(name) if names.len() == 1 => *name,
        _ => ("item", "items"),
    };
    if count == 1 { one } else { many }
}

fn name(record: &Touched) -> (&'static str, &'static str) {
    match (record.record_type.as_str(), record.kind.as_deref()) {
        ("node", Some("doc")) => ("document", "documents"),
        ("node", Some("postit")) => ("note", "notes"),
        ("node", Some("session")) => ("session", "sessions"),
        ("node", Some("terminal")) => ("terminal", "terminals"),
        ("shape", _) => ("shape", "shapes"),
        ("text", _) => ("text", "texts"),
        ("connector", _) => ("connection", "connections"),
        ("frame", _) => ("frame", "frames"),
        ("group", _) => ("group", "groups"),
        _ => ("item", "items"),
    }
}

/// A batch that changed only the board's own record (title, pin, archive, tags).
fn board_summary(board: &Touched, ops: &[BoardOp]) -> String {
    if board.created {
        return "created the board".to_owned();
    }
    let set = |field: &str| ops.iter().rev().find_map(|op| op.set.get(field));
    if let Some(title) = set("title").and_then(Value::as_str) {
        return format!("renamed the board to “{title}”");
    }
    if let Some(pinned) = set("pinned").and_then(Value::as_bool) {
        return if pinned {
            "pinned the board"
        } else {
            "unpinned the board"
        }
        .to_owned();
    }
    match board.archived {
        Some(true) => "archived the board".to_owned(),
        Some(false) => "unarchived the board".to_owned(),
        None if board.fields.contains("tag_ids") => "changed the board's tags".to_owned(),
        None => "changed the board".to_owned(),
    }
}
