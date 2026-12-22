//! A taskboard's statuses, the columns of its board: adding, renaming, moving and removing them, and
//! the prefix of its tasks' keys. Every status has a category; a taskboard keeps at least one status
//! of each category and exactly one canceled, and keeps them grouped by category, in category order.

use morgan_protocol::{Board, Layout, Status, StatusCategory, Task, Written};

use crate::items::{live_board, live_tasks, stored_board, to_value};
use crate::order::between;
use crate::tasks::task_ref;
use crate::writer::{Writer, finish};
use crate::{Core, CoreError, Ctx, RecordKind, RecordRef};

const NAME_MAX: usize = 40;
const STATUSES_MAX: usize = 20;
const PREFIX_MAX: usize = 5;

/// A status to add: its name, its category and its place among that category's statuses (the end
/// when absent).
#[derive(Clone, Copy, Debug)]
pub struct NewStatus<'a> {
    pub name: &'a str,
    pub category: StatusCategory,
    pub index: Option<u32>,
}

impl Core {
    pub fn add_status(
        &mut self,
        ctx: &Ctx,
        id: &str,
        new: NewStatus<'_>,
    ) -> Result<Written<Board>, CoreError> {
        let NewStatus {
            name,
            category,
            index,
        } = new;
        let name = clean_name(name)?;
        if category == StatusCategory::Canceled {
            return Err(CoreError::invalid(
                "A taskboard has only one canceled status",
            ));
        }
        self.change_board(ctx, id, |board| {
            if board.statuses.len() >= STATUSES_MAX {
                return Err(CoreError::invalid(format!(
                    "A taskboard has at most {STATUSES_MAX} statuses"
                )));
            }
            let status = Status::new(fresh_id(board, &name), name, category);
            let at = slot_in_category(board, category, index.map(|index| index as usize));
            board.statuses.insert(at, status);
            Ok(())
        })
    }

    pub fn rename_status(
        &mut self,
        ctx: &Ctx,
        id: &str,
        status: &str,
        name: &str,
    ) -> Result<Written<Board>, CoreError> {
        let name = clean_name(name)?;
        self.change_board(ctx, id, |board| {
            let at = position(board, status)?;
            board.statuses[at].name = name;
            Ok(())
        })
    }

    /// Puts a status at `index` among the statuses of its category.
    pub fn move_status(
        &mut self,
        ctx: &Ctx,
        id: &str,
        status: &str,
        index: u32,
    ) -> Result<Written<Board>, CoreError> {
        self.change_board(ctx, id, |board| {
            let at = position(board, status)?;
            let moved = board.statuses.remove(at);
            let to = slot_in_category(board, moved.category, Some(index as usize));
            board.statuses.insert(to, moved);
            Ok(())
        })
    }

    /// Removes a status and sends its tasks, in their order, to the bottom of `to` (the first backlog
    /// status when absent), in one change.
    pub fn remove_status(
        &mut self,
        ctx: &Ctx,
        id: &str,
        status: &str,
        to: Option<&str>,
    ) -> Result<Written<Board>, CoreError> {
        let at = self.now();
        let right = self.right(ctx, at)?;
        let mut writer = Writer::new(self.store.begin()?, ctx, right, at, None);
        let old = taskboard(&writer, &ctx.workspace, id)?;
        let removed = old.statuses[position(&old, status)?].clone();
        let left = old
            .statuses
            .iter()
            .filter(|known| known.category == removed.category)
            .count();
        if left < 2 {
            return Err(CoreError::invalid(format!(
                "{} is the only status in its category: it can be renamed, not removed",
                removed.name
            )));
        }
        let target = status_of(&old, to)?;
        if target.id == removed.id {
            return Err(CoreError::invalid(
                "Tasks move to another status, not to the one being removed",
            ));
        }
        let tasks = live_tasks(writer.tx.as_ref(), &ctx.workspace, id)?;
        for task in rehomed(&tasks, &removed.id, target, at) {
            let old_task = tasks.iter().find(|known| known.id == task.id);
            let old_task = old_task.map(to_value).unwrap_or_default();
            writer.update(task_ref(&task), &old_task, &to_value(&task))?;
        }
        let mut new = old.clone();
        new.statuses.retain(|known| known.id != removed.id);
        writer.update(board_ref(id), &stored_board(&old), &stored_board(&new))?;
        let change = finish(self.events.as_ref(), &mut self.leases, writer)?;
        Ok(Written { value: new, change })
    }

    /// What the keys of a taskboard's tasks start with.
    pub fn set_prefix(
        &mut self,
        ctx: &Ctx,
        id: &str,
        prefix: &str,
    ) -> Result<Written<Board>, CoreError> {
        let prefix = prefix.trim().to_uppercase();
        let valid = (1..=PREFIX_MAX).contains(&prefix.chars().count())
            && prefix.chars().all(|c| c.is_ascii_alphanumeric());
        if !valid {
            return Err(CoreError::invalid(format!(
                "The prefix has 1 to {PREFIX_MAX} letters or digits"
            )));
        }
        self.change_board(ctx, id, |board| {
            board.prefix = prefix;
            Ok(())
        })
    }

    /// Writes one change to a taskboard's statuses or prefix.
    fn change_board(
        &mut self,
        ctx: &Ctx,
        id: &str,
        change: impl FnOnce(&mut Board) -> Result<(), CoreError>,
    ) -> Result<Written<Board>, CoreError> {
        let at = self.now();
        let right = self.right(ctx, at)?;
        let mut writer = Writer::new(self.store.begin()?, ctx, right, at, None);
        let old = taskboard(&writer, &ctx.workspace, id)?;
        let mut new = old.clone();
        change(&mut new)?;
        writer.update(board_ref(id), &stored_board(&old), &stored_board(&new))?;
        let change = finish(self.events.as_ref(), &mut self.leases, writer)?;
        Ok(Written { value: new, change })
    }
}

/// The statuses a new taskboard starts with, one per category and two started.
pub(crate) fn default_statuses() -> Vec<Status> {
    [
        ("backlog", "Backlog", StatusCategory::Backlog),
        ("todo", "Todo", StatusCategory::Unstarted),
        ("in-progress", "In Progress", StatusCategory::Started),
        ("done", "Done", StatusCategory::Completed),
        ("canceled", "Canceled", StatusCategory::Canceled),
    ]
    .into_iter()
    .map(|(id, name, category)| Status::new(id, name, category))
    .collect()
}

/// The prefix of a new taskboard's keys: the first three letters or digits of its title, in capitals.
pub(crate) fn prefix_from(title: &str) -> String {
    let prefix: String = title
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .take(3)
        .collect::<String>()
        .to_uppercase();
    if prefix.is_empty() {
        "T".to_owned()
    } else {
        prefix
    }
}

/// The board's prefix, or one from its title when it has none yet.
pub(crate) fn prefix_of(board: &Board) -> String {
    if board.prefix.is_empty() {
        prefix_from(&board.title)
    } else {
        board.prefix.clone()
    }
}

/// The status, checked; the first backlog status when absent.
pub(crate) fn status_of<'a>(board: &'a Board, id: Option<&str>) -> Result<&'a Status, CoreError> {
    let found = match id {
        Some(id) => board.statuses.iter().find(|known| known.id == id),
        None => board
            .statuses
            .iter()
            .find(|known| known.category == StatusCategory::Backlog)
            .or_else(|| board.statuses.first()),
    };
    found.ok_or_else(|| CoreError::invalid(format!("The board has no status {}", id.unwrap_or(""))))
}

/// Where a status of `category` goes in the list: at `index` among that category's statuses.
fn slot_in_category(board: &Board, category: StatusCategory, index: Option<usize>) -> usize {
    let start = board
        .statuses
        .iter()
        .take_while(|known| known.category < category)
        .count();
    let count = board
        .statuses
        .iter()
        .filter(|known| known.category == category)
        .count();
    start + index.unwrap_or(count).min(count)
}

/// The tasks of `from`, in their order, moved to the bottom of `to`.
fn rehomed(tasks: &[Task], from: &str, to: &Status, at: i64) -> Vec<Task> {
    let mut last = tasks
        .iter()
        .filter(|task| task.status == to.id)
        .map(|task| task.order.clone())
        .max();
    let mut moving: Vec<&Task> = tasks.iter().filter(|task| task.status == from).collect();
    moving.sort_by(|a, b| a.order.cmp(&b.order));
    moving
        .into_iter()
        .map(|task| {
            let order = between(last.as_deref(), None);
            last = Some(order.clone());
            crate::tasks::entered(task.clone(), to, order, at)
        })
        .collect()
}

pub(crate) fn taskboard(writer: &Writer<'_>, ws: &str, id: &str) -> Result<Board, CoreError> {
    let board = live_board(writer.tx.as_ref(), ws, id)?;
    if board.layout != Layout::Taskboard {
        return Err(CoreError::invalid(
            "Only a taskboard has statuses and tasks",
        ));
    }
    Ok(board)
}

fn position(board: &Board, status: &str) -> Result<usize, CoreError> {
    board
        .statuses
        .iter()
        .position(|known| known.id == status)
        .ok_or_else(|| CoreError::invalid(format!("The board has no status {status}")))
}

fn clean_name(name: &str) -> Result<String, CoreError> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > NAME_MAX {
        return Err(CoreError::invalid(format!(
            "A status name has 1 to {NAME_MAX} characters"
        )));
    }
    Ok(name.to_owned())
}

/// An id for a new status from its name: lowercase letters, digits and hyphens, not taken yet.
fn fresh_id(board: &Board, name: &str) -> String {
    let words: Vec<String> = name
        .to_lowercase()
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|word| !word.is_empty())
        .map(str::to_owned)
        .collect();
    let base = if words.is_empty() {
        "status".to_owned()
    } else {
        words.join("-")
    };
    let taken = |id: &str| board.statuses.iter().any(|known| known.id == id);
    (1..)
        .map(|n| {
            if n == 1 {
                base.clone()
            } else {
                format!("{base}-{n}")
            }
        })
        .find(|id| !taken(id))
        .unwrap_or(base)
}

fn board_ref(id: &str) -> RecordRef<'_> {
    RecordRef {
        kind: RecordKind::Board,
        id,
        board: id,
    }
}
