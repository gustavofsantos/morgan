//! Reading and writing records as protocol types.

use morgan_protocol::{Board, Diagram, Line, Note, Task};
use serde::Serialize;
use serde::de::DeserializeOwned;
use serde_json::Value;

use crate::{CoreError, RecordKind, StoreError, Tx};

pub(crate) fn to_value(item: &impl Serialize) -> Value {
    serde_json::to_value(item).unwrap_or(Value::Null)
}

pub(crate) fn from_value<T: DeserializeOwned>(value: Value) -> Result<T, CoreError> {
    serde_json::from_value(value)
        .map_err(|error| CoreError::Store(StoreError(format!("bad record: {error}"))))
}

pub(crate) fn get<T: DeserializeOwned>(
    tx: &dyn Tx,
    ws: &str,
    kind: RecordKind,
    id: &str,
) -> Result<Option<T>, CoreError> {
    tx.record(ws, kind, id)?.map(from_value).transpose()
}

pub(crate) fn all<T: DeserializeOwned>(
    tx: &dyn Tx,
    ws: &str,
    kind: RecordKind,
    board: Option<&str>,
) -> Result<Vec<T>, CoreError> {
    tx.records(ws, kind, board)?
        .into_iter()
        .map(from_value)
        .collect()
}

/// A board as stored: `opened_at` lives in recents, not in the record.
pub(crate) fn stored_board(board: &Board) -> Value {
    let mut board = board.clone();
    board.opened_at = None;
    to_value(&board)
}

pub(crate) fn live_board(tx: &dyn Tx, ws: &str, id: &str) -> Result<Board, CoreError> {
    get::<Board>(tx, ws, RecordKind::Board, id)?
        .filter(|board| board.archived_at.is_none())
        .ok_or_else(|| CoreError::not_found(format!("O quadro {id}")))
}

pub(crate) fn live_note(tx: &dyn Tx, ws: &str, id: &str) -> Result<Note, CoreError> {
    get::<Note>(tx, ws, RecordKind::Note, id)?
        .filter(|note| note.archived_at.is_none())
        .ok_or_else(|| CoreError::not_found(format!("A nota {id}")))
}

pub(crate) fn live_notes(tx: &dyn Tx, ws: &str, board: &str) -> Result<Vec<Note>, CoreError> {
    let notes: Vec<Note> = all(tx, ws, RecordKind::Note, Some(board))?;
    Ok(notes
        .into_iter()
        .filter(|note| note.archived_at.is_none())
        .collect())
}

pub(crate) fn live_task(tx: &dyn Tx, ws: &str, id: &str) -> Result<Task, CoreError> {
    get::<Task>(tx, ws, RecordKind::Task, id)?
        .filter(|task| task.archived_at.is_none())
        .ok_or_else(|| CoreError::not_found(format!("A tarefa {id}")))
}

/// A board's tasks, archived ones included, oldest first.
pub(crate) fn every_task(tx: &dyn Tx, ws: &str, board: &str) -> Result<Vec<Task>, CoreError> {
    all(tx, ws, RecordKind::Task, Some(board))
}

/// A board's live tasks, oldest first.
pub(crate) fn live_tasks(tx: &dyn Tx, ws: &str, board: &str) -> Result<Vec<Task>, CoreError> {
    let tasks = every_task(tx, ws, board)?;
    Ok(tasks
        .into_iter()
        .filter(|task| task.archived_at.is_none())
        .collect())
}

pub(crate) fn live_lines(tx: &dyn Tx, ws: &str, board: &str) -> Result<Vec<Line>, CoreError> {
    let lines: Vec<Line> = all(tx, ws, RecordKind::Line, Some(board))?;
    Ok(lines
        .into_iter()
        .filter(|line| line.archived_at.is_none())
        .collect())
}

pub(crate) fn live_diagram(tx: &dyn Tx, ws: &str, id: &str) -> Result<Diagram, CoreError> {
    get::<Diagram>(tx, ws, RecordKind::Diagram, id)?
        .filter(|diagram| diagram.archived_at.is_none())
        .ok_or_else(|| CoreError::not_found(format!("O diagrama {id}")))
}

/// The live members of a diagram, oldest first.
pub(crate) fn live_members(tx: &dyn Tx, ws: &str, diagram: &str) -> Result<Vec<Note>, CoreError> {
    let members = tx
        .members(ws, diagram)?
        .into_iter()
        .map(from_value::<Note>)
        .collect::<Result<Vec<_>, _>>()?;
    Ok(members
        .into_iter()
        .filter(|note| note.archived_at.is_none())
        .collect())
}

/// Whether a live note is a member of some diagram.
pub(crate) fn is_member(tx: &dyn Tx, ws: &str, id: &str) -> Result<bool, CoreError> {
    Ok(get::<Note>(tx, ws, RecordKind::Note, id)?
        .is_some_and(|note| note.archived_at.is_none() && note.diagram.is_some()))
}

/// The live diagrams of a board.
pub(crate) fn live_diagrams(tx: &dyn Tx, ws: &str, board: &str) -> Result<Vec<Diagram>, CoreError> {
    let diagrams: Vec<Diagram> = all(tx, ws, RecordKind::Diagram, Some(board))?;
    Ok(diagrams
        .into_iter()
        .filter(|diagram| diagram.archived_at.is_none())
        .collect())
}
