//! Writes one change: opens a transaction, appends ops, keeps records current, and on commit gives
//! back the change and its event. A write that touches a diagram's content also bumps that diagram's
//! revision, in the same change, so a batch read earlier is refused.

use std::collections::{BTreeMap, BTreeSet};

use morgan_protocol::{Address, Change, Event, Millis};
use serde_json::{Map, Value};

use crate::rights::{Right, held};
use crate::tokens::Leases;
use crate::{CoreError, Ctx, EventSink, Op, RecordKind, RecordRef, Tx};

/// The diagram fields that only the bookkeeping writes; Undo does not restore them.
pub(crate) const BOOKKEEPING: [&str; 2] = ["revision", "changed"];

pub(crate) struct Writer<'a> {
    pub tx: Box<dyn Tx + 'a>,
    pub ws: String,
    pub at: Millis,
    change: Change,
    right: Right,
    inserted: bool,
    boards: BTreeSet<String>,
    notes: BTreeSet<String>,
    lines: BTreeSet<String>,
    tasks: BTreeSet<String>,
    /// The diagrams whose content this change touched; each gets a new revision on commit.
    diagrams: BTreeSet<String>,
    /// For each diagram, the notes and lines of it that this change wrote.
    items: BTreeMap<String, BTreeSet<String>>,
    addenda: BTreeSet<String>,
    /// The agents whose mailbox or settings this change wrote.
    mailboxes: BTreeSet<String>,
    /// The projects this change wrote.
    projects: BTreeSet<String>,
    /// The notes an agent's token comes to hold with this change.
    claims: BTreeSet<String>,
    last_seq: i64,
}

impl<'a> Writer<'a> {
    pub fn new(
        tx: Box<dyn Tx + 'a>,
        ctx: &Ctx,
        right: Right,
        at: Millis,
        reverts: Option<String>,
    ) -> Self {
        let id = crate::new_id();
        Self {
            tx,
            ws: ctx.workspace.clone(),
            at,
            change: Change {
                address: Address::change(&id),
                id,
                author: ctx.author.clone(),
                connection: ctx.connection.clone(),
                started_at: at,
                reverts,
                work: right.work(),
            },
            right,
            inserted: false,
            boards: BTreeSet::new(),
            notes: BTreeSet::new(),
            lines: BTreeSet::new(),
            tasks: BTreeSet::new(),
            diagrams: BTreeSet::new(),
            items: BTreeMap::new(),
            addenda: BTreeSet::new(),
            mailboxes: BTreeSet::new(),
            projects: BTreeSet::new(),
            claims: BTreeSet::new(),
            last_seq: 0,
        }
    }

    /// Writes a new record whole.
    pub fn create(&mut self, record: RecordRef<'_>, value: &Value) -> Result<(), CoreError> {
        let value = &stored(record, value);
        self.check(record, value, true)?;
        self.append(record, "", Value::Null, value.clone())?;
        self.tx.put_record(&self.ws, record, value)?;
        self.track(record, &Value::Null, value);
        Ok(())
    }

    /// Writes the fields of `new` that differ from `old`, one op each.
    pub fn update(
        &mut self,
        record: RecordRef<'_>,
        old: &Value,
        new: &Value,
    ) -> Result<(), CoreError> {
        let (old, new) = (&stored(record, old), &stored(record, new));
        let empty = Map::new();
        let before = old.as_object().unwrap_or(&empty);
        let after = new.as_object().unwrap_or(&empty);
        let changed: Vec<(&String, Value, &Value)> = after
            .iter()
            .map(|(field, value)| {
                let prev = before.get(field).cloned().unwrap_or(Value::Null);
                (field, prev, value)
            })
            .filter(|(_, prev, value)| prev != *value)
            .collect();
        if changed.is_empty() {
            return Ok(());
        }
        self.check(record, new, false)?;
        for (field, prev, value) in changed {
            self.append(record, field, prev, value.clone())?;
        }
        self.tx.put_record(&self.ws, record, new)?;
        self.track(record, old, new);
        Ok(())
    }

    /// Refuses a write the writer has no right to, and notes what it comes to hold.
    fn check(
        &mut self,
        record: RecordRef<'_>,
        value: &Value,
        creates: bool,
    ) -> Result<(), CoreError> {
        self.right.allows(record, value, creates)?;
        self.claims.extend(held(record, value));
        Ok(())
    }

    /// Counts a board as touched by the change, such as the whiteboard a note left.
    pub fn touch(&mut self, board: &str) {
        self.boards.insert(board.to_owned());
    }

    /// Remembers which diagrams a write touches, through the note or line's `diagram` field, before
    /// and after the write, and which of their items it wrote.
    fn track(&mut self, record: RecordRef<'_>, old: &Value, new: &Value) {
        if record.kind == RecordKind::Diagram {
            self.diagrams.insert(record.id.to_owned());
            return;
        }
        if record.kind == RecordKind::Board {
            return;
        }
        for value in [old, new] {
            if let Some(diagram) = value.get("diagram").and_then(Value::as_str) {
                self.diagrams.insert(diagram.to_owned());
                self.items
                    .entry(diagram.to_owned())
                    .or_default()
                    .insert(record.id.to_owned());
            }
        }
    }

    fn append(
        &mut self,
        record: RecordRef<'_>,
        field: &str,
        prev: Value,
        value: Value,
    ) -> Result<(), CoreError> {
        if !self.inserted {
            self.tx.insert_change(&self.ws, &self.change)?;
            self.inserted = true;
        }
        let op = Op {
            seq: 0,
            change: self.change.id.clone(),
            kind: record.kind,
            id: record.id.to_owned(),
            board: record.board.to_owned(),
            field: field.to_owned(),
            prev,
            value,
            at: self.at,
        };
        self.last_seq = self.tx.append_op(&self.ws, &op)?;
        match record.kind {
            RecordKind::Agent | RecordKind::Thread | RecordKind::Message | RecordKind::Request => {
                self.mailboxes.insert(record.board.to_owned());
                return Ok(());
            }
            RecordKind::Project => {
                self.projects.insert(record.board.to_owned());
                return Ok(());
            }
            _ => {
                self.boards.insert(record.board.to_owned());
            }
        }
        match record.kind {
            RecordKind::Note => {
                self.notes.insert(record.id.to_owned());
            }
            RecordKind::Line => {
                self.lines.insert(record.id.to_owned());
            }
            RecordKind::Task => {
                self.tasks.insert(record.id.to_owned());
            }
            RecordKind::Addendum => {
                self.addenda.insert(record.id.to_owned());
            }
            _ => {}
        }
        Ok(())
    }

    /// Gives each diagram this change touched its next revision, and records which of its items
    /// the change wrote. The bookkeeping is not a right: it follows the write that caused it.
    fn bump_diagrams(&mut self) -> Result<(), CoreError> {
        for diagram in std::mem::take(&mut self.diagrams) {
            let Some(old) = self.tx.record(&self.ws, RecordKind::Diagram, &diagram)? else {
                continue;
            };
            let board = old["boardId"].as_str().unwrap_or_default().to_owned();
            let revision = old["revision"].as_i64().unwrap_or(0) + 1;
            let mut changed = old["changed"].as_object().cloned().unwrap_or_default();
            for item in self.items.get(&diagram).into_iter().flatten() {
                changed.insert(item.clone(), revision.into());
            }
            let mut new = old.clone();
            new["revision"] = revision.into();
            new["changed"] = Value::Object(changed);
            let record = RecordRef {
                kind: RecordKind::Diagram,
                id: &diagram,
                board: &board,
            };
            for field in BOOKKEEPING {
                let (prev, value) = (old[field].clone(), new[field].clone());
                self.append(record, field, prev, value)?;
            }
            self.tx.put_record(&self.ws, record, &new)?;
        }
        Ok(())
    }

    /// Commits. The event is `None` when nothing was written.
    pub fn commit(mut self) -> Result<(Change, Option<Event>), CoreError> {
        self.bump_diagrams()?;
        self.tx.commit()?;
        let event = self.inserted.then(|| Event {
            seq: self.last_seq,
            change: self.change.clone(),
            boards: self.boards.into_iter().collect(),
            notes: self.notes.into_iter().collect(),
            lines: self.lines.into_iter().collect(),
            tasks: self.tasks.into_iter().collect(),
            addenda: self.addenda.into_iter().collect(),
            mailboxes: self.mailboxes.into_iter().collect(),
            projects: self.projects.into_iter().collect(),
        });
        Ok((self.change, event))
    }
}

/// A record as stored: a note's addenda and a task's comments live in their own records, and a task's
/// key and run are read from its board and its thread; all are filled on read.
fn stored(record: RecordRef<'_>, value: &Value) -> Value {
    let mut value = value.clone();
    let filled: &[&str] = match record.kind {
        RecordKind::Note => &["addenda"],
        RecordKind::Task => &["key", "run", "comments"],
        _ => &[],
    };
    if let Some(fields) = value.as_object_mut() {
        for field in filled {
            fields.remove(*field);
        }
    }
    value
}

/// Commits a writer, emits its event and lets the agent's token hold the notes it wrote.
pub(crate) fn finish(
    events: &dyn EventSink,
    leases: &mut Leases,
    mut writer: Writer<'_>,
) -> Result<Change, CoreError> {
    let claims = std::mem::take(&mut writer.claims);
    let (change, event) = writer.commit()?;
    if let Some(work) = &change.work {
        leases.claim(work, claims);
    }
    if let Some(event) = event {
        events.emit(event);
    }
    Ok(change)
}
