//! Tasks on a taskboard: their own records, not notes. Creating, changing and moving them, and making
//! one from a whiteboard note. Giving a task to an agent sends it to the agent's mailbox (`dispatch`).

use morgan_protocol::{
    Address, Assignee, Layout, Priority, Status, Task, TaskInit, TaskPatch, Written,
};

use crate::items::{every_task, live_board, live_note, live_task, live_tasks, to_value};
use crate::order::between;
use crate::statuses::{status_of, taskboard};
use crate::task_runs::plan_thread;
use crate::writer::{Writer, finish};
use crate::{Core, CoreError, Ctx, RecordKind, RecordRef};

const TITLE_MAX: usize = 300;
const DESCRIPTION_MAX: usize = 20_000;

impl Core {
    pub fn create_task(
        &mut self,
        ctx: &Ctx,
        board: &str,
        init: TaskInit,
    ) -> Result<Written<Task>, CoreError> {
        self.new_task(ctx, board, init, None)
    }

    fn new_task(
        &mut self,
        ctx: &Ctx,
        board: &str,
        init: TaskInit,
        from_note: Option<String>,
    ) -> Result<Written<Task>, CoreError> {
        let title = clean_title(&init.title)?;
        let description = clean_description(init.description.as_deref().unwrap_or_default())?;
        let at = self.now();
        let right = self.right(ctx, at)?;
        let mut writer = Writer::new(self.store.begin()?, ctx, right, at, None);
        let ws = ctx.workspace.clone();
        let found = taskboard(&writer, &ws, board)?;
        let status = status_of(&found, init.status.as_deref())?.clone();
        if let Some(Assignee::Agent { id }) = &init.assignee {
            crate::agents::live_agent(writer.tx.as_ref(), &ws, id)?;
        }
        let tasks = live_tasks(writer.tx.as_ref(), &ws, board)?;
        let number = next_number(&every_task(writer.tx.as_ref(), &ws, board)?);
        let id = crate::new_id();
        let mut task = Task {
            address: Address::task(&id),
            id: id.clone(),
            board_id: board.to_owned(),
            number,
            key: String::new(),
            title,
            description,
            status: status.id.clone(),
            priority: init.priority.unwrap_or_default(),
            assignee: init.assignee,
            thread_id: None,
            order: slot(&tasks, &status.id, None, 0),
            author: ctx.author.clone(),
            created_at: at,
            status_at: at,
            closed_at: status.category.is_closed().then_some(at),
            archived_at: None,
            from_note,
            run: None,
            comments: Vec::new(),
        };
        task.thread_id = plan_thread(writer.tx.as_ref(), &ws, &task, None)?;
        writer.create(task_ref(&task), &to_value(&task))?;
        let change = finish(self.events.as_ref(), &mut self.leases, writer)?;
        task.key = crate::task_runs::key_of(&found, &task);
        self.dispatch(
            ctx,
            Written {
                value: task,
                change,
            },
            None,
        )
    }

    pub fn update_task(
        &mut self,
        ctx: &Ctx,
        id: &str,
        patch: TaskPatch,
    ) -> Result<Written<Task>, CoreError> {
        let at = self.now();
        let right = self.right(ctx, at)?;
        let mut writer = Writer::new(self.store.begin()?, ctx, right, at, None);
        let ws = ctx.workspace.clone();
        let old = live_task(writer.tx.as_ref(), &ws, id)?;
        let mut new = old.clone();
        if let Some(title) = patch.title {
            new.title = clean_title(&title)?;
        }
        if let Some(description) = patch.description {
            new.description = clean_description(&description)?;
        }
        new.priority = patch.priority.unwrap_or(new.priority);
        if let Some(assignee) = patch.assignee {
            if let Some(Assignee::Agent { id }) = &assignee {
                crate::agents::live_agent(writer.tx.as_ref(), &ws, id)?;
            }
            new.assignee = assignee;
        }
        new.thread_id = plan_thread(writer.tx.as_ref(), &ws, &new, old.assignee.as_ref())?;
        writer.update(task_ref(&new), &to_value(&old), &to_value(&new))?;
        let change = finish(self.events.as_ref(), &mut self.leases, writer)?;
        let written = Written { value: new, change };
        self.dispatch(ctx, written, old.assignee.as_ref())
    }

    /// Moves a task to `status`, at `index` among that status's other tasks (0 is the top).
    pub fn move_task(
        &mut self,
        ctx: &Ctx,
        id: &str,
        status: &str,
        index: Option<u32>,
    ) -> Result<Written<Task>, CoreError> {
        let at = self.now();
        let right = self.right(ctx, at)?;
        let mut writer = Writer::new(self.store.begin()?, ctx, right, at, None);
        let ws = ctx.workspace.clone();
        let old = live_task(writer.tx.as_ref(), &ws, id)?;
        let board = taskboard(&writer, &ws, &old.board_id)?;
        let status = status_of(&board, Some(status))?;
        let tasks = live_tasks(writer.tx.as_ref(), &ws, &board.id)?;
        let order = slot(&tasks, &status.id, Some(id), index.unwrap_or(0) as usize);
        let new = if old.status == status.id {
            Task {
                order,
                ..old.clone()
            }
        } else {
            entered(old.clone(), status, order, at)
        };
        writer.update(task_ref(&new), &to_value(&old), &to_value(&new))?;
        let change = finish(self.events.as_ref(), &mut self.leases, writer)?;
        let value = self.reread_task(ctx, &new.id)?;
        Ok(Written { value, change })
    }

    /// A task on the taskboard `to` from a whiteboard note: its first line is the title and the rest
    /// the description. The note stays on its whiteboard.
    pub fn task_from_note(
        &mut self,
        ctx: &Ctx,
        note: &str,
        to: &str,
    ) -> Result<Written<Task>, CoreError> {
        let tx = self.store.begin()?;
        let found = live_note(tx.as_ref(), &ctx.workspace, note)?;
        let from = live_board(tx.as_ref(), &ctx.workspace, &found.board_id)?;
        drop(tx);
        if from.layout != Layout::Whiteboard {
            return Err(CoreError::invalid(
                "Uma tarefa nasce de uma nota de whiteboard",
            ));
        }
        let (title, description) = split_text(&found.text);
        let init = TaskInit {
            title,
            description: Some(description),
            ..TaskInit::default()
        };
        self.new_task(ctx, to, init, Some(found.id))
    }

    /// A task as it stands now, with its key and its agent's state.
    pub(crate) fn reread_task(&mut self, ctx: &Ctx, id: &str) -> Result<Task, CoreError> {
        let tx = self.store.begin()?;
        let task = live_task(tx.as_ref(), &ctx.workspace, id)?;
        let board = live_board(tx.as_ref(), &ctx.workspace, &task.board_id)?;
        drop(tx);
        let mut tasks = vec![task];
        self.fill_tasks(ctx, &board, &mut tasks)?;
        Ok(tasks.remove(0))
    }
}

/// A task coming into `status` at `order`: it starts counting its time there, and is closed or opened
/// again by the status's category.
pub(crate) fn entered(task: Task, status: &Status, order: String, at: i64) -> Task {
    let closed_at = if status.category.is_closed() {
        task.closed_at.or(Some(at))
    } else {
        None
    };
    Task {
        status: status.id.clone(),
        order,
        status_at: at,
        closed_at,
        ..task
    }
}

/// The next number on a board, counting archived tasks so a number is never given twice.
fn next_number(tasks: &[Task]) -> u32 {
    tasks.iter().map(|task| task.number).max().unwrap_or(0) + 1
}

/// An order key for position `index` among the tasks of `status`, leaving `moving` out.
pub(crate) fn slot(tasks: &[Task], status: &str, moving: Option<&str>, index: usize) -> String {
    let mut keys: Vec<&str> = tasks
        .iter()
        .filter(|task| task.status == status && Some(task.id.as_str()) != moving)
        .map(|task| task.order.as_str())
        .collect();
    keys.sort_unstable();
    let index = index.min(keys.len());
    let before = index.checked_sub(1).and_then(|at| keys.get(at)).copied();
    between(before, keys.get(index).copied())
}

/// A note's first line as a title, without Markdown heading marks, and the rest as the description.
pub(crate) fn split_text(text: &str) -> (String, String) {
    let text = text.trim();
    let (first, rest) = text.split_once('\n').unwrap_or((text, ""));
    let title = first.trim_start_matches('#').trim();
    let title = if title.is_empty() { "Untitled" } else { title };
    (
        title.chars().take(TITLE_MAX).collect(),
        rest.trim().to_owned(),
    )
}

fn clean_title(title: &str) -> Result<String, CoreError> {
    let title = title.trim();
    if title.is_empty() || title.chars().count() > TITLE_MAX {
        return Err(CoreError::invalid(format!(
            "O título de uma tarefa tem de 1 a {TITLE_MAX} caracteres"
        )));
    }
    Ok(title.to_owned())
}

fn clean_description(description: &str) -> Result<String, CoreError> {
    if description.chars().count() > DESCRIPTION_MAX {
        return Err(CoreError::invalid(format!(
            "A descrição passa de {DESCRIPTION_MAX} caracteres"
        )));
    }
    Ok(description.trim_end().to_owned())
}

/// Whether two assignees are the same agent.
pub(crate) fn same_agent(a: Option<&Assignee>, b: Option<&Assignee>) -> bool {
    matches!((a, b), (Some(Assignee::Agent { id: x }), Some(Assignee::Agent { id: y })) if x == y)
}

pub(crate) fn task_ref(task: &Task) -> RecordRef<'_> {
    RecordRef {
        kind: RecordKind::Task,
        id: &task.id,
        board: &task.board_id,
    }
}

/// The priority's word, for an agent's brief.
pub(crate) fn priority_word(priority: Priority) -> &'static str {
    match priority {
        Priority::None => "no priority",
        Priority::Urgent => "urgent",
        Priority::High => "high",
        Priority::Medium => "medium",
        Priority::Low => "low",
    }
}
