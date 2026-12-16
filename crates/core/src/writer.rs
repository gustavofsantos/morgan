//! Writes one change: opens a transaction, appends ops, keeps records current, and on commit gives
//! back the change and its event.

use std::collections::BTreeSet;

use morgan_protocol::{Address, Change, Event, Millis};
use serde_json::{Map, Value};

use crate::rights::{Right, held};
use crate::tokens::Leases;
use crate::{CoreError, Ctx, EventSink, Op, RecordKind, RecordRef, Tx};

pub(crate) struct Writer<'a> {
    pub tx: Box<dyn Tx + 'a>,
    pub ws: String,
    pub at: Millis,
    change: Change,
    right: Right,
    inserted: bool,
    boards: BTreeSet<String>,
    notes: BTreeSet<String>,
    addenda: BTreeSet<String>,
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
            addenda: BTreeSet::new(),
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
        self.boards.insert(record.board.to_owned());
        match record.kind {
            RecordKind::Note => {
                self.notes.insert(record.id.to_owned());
            }
            RecordKind::Addendum => {
                self.addenda.insert(record.id.to_owned());
            }
            _ => {}
        }
        Ok(())
    }

    /// Commits. The event is `None` when nothing was written.
    pub fn commit(self) -> Result<(Change, Option<Event>), CoreError> {
        self.tx.commit()?;
        let event = self.inserted.then(|| Event {
            seq: self.last_seq,
            change: self.change.clone(),
            boards: self.boards.into_iter().collect(),
            notes: self.notes.into_iter().collect(),
            addenda: self.addenda.into_iter().collect(),
        });
        Ok((self.change, event))
    }
}

/// A record as stored: a note's addenda live in their own records and are filled on read.
fn stored(record: RecordRef<'_>, value: &Value) -> Value {
    let mut value = value.clone();
    if record.kind == RecordKind::Note
        && let Some(fields) = value.as_object_mut()
    {
        fields.remove("addenda");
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
