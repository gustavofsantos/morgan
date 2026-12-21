//! Tasks and agents: a task given to an agent goes to the agent's mailbox, in a thread of its own, and
//! the task reads where the agent stands from that thread. Also the key a task is shown by (SUM-14).

use morgan_protocol::{
    Address, Agent, Assignee, Board, Message, RunState, StatusCategory, Task, Thread, Written,
};

use crate::agents::live_agent;
use crate::items::{get, to_value};
use crate::mail::{is_agent, messages_of, write_message};
use crate::rights::Right;
use crate::statuses::prefix_of;
use crate::tasks::{priority_word, same_agent};
use crate::writer::{Writer, finish};
use crate::{Core, CoreError, Ctx, RecordKind, Tx};

/// What a task is shown by: its board's prefix and its number.
pub(crate) fn key_of(board: &Board, task: &Task) -> String {
    format!("{}-{}", prefix_of(board), task.number)
}

/// The thread a task given to `assignee` will be sent in: its own thread when it is already that
/// agent's, a new one otherwise. Only an agent gets a thread.
pub(crate) fn plan_thread(
    tx: &dyn Tx,
    ws: &str,
    task: &Task,
    old: Option<&Assignee>,
) -> Result<Option<String>, CoreError> {
    let Some(Assignee::Agent { id }) = &task.assignee else {
        return Ok(task.thread_id.clone());
    };
    if same_agent(old, task.assignee.as_ref()) {
        return Ok(task.thread_id.clone());
    }
    let own = match &task.thread_id {
        Some(thread) => get::<Thread>(tx, ws, RecordKind::Thread, thread)?
            .is_some_and(|found| found.agent_id == *id),
        None => false,
    };
    Ok(if own {
        task.thread_id.clone()
    } else {
        Some(crate::new_id())
    })
}

impl Core {
    /// Sends a task that just went to an agent to the agent's mailbox, which starts a run. Nothing
    /// happens when the task stays with the same agent, or goes to the person or to nobody.
    pub(crate) fn dispatch(
        &mut self,
        ctx: &Ctx,
        written: Written<Task>,
        old: Option<&Assignee>,
    ) -> Result<Written<Task>, CoreError> {
        let task = written.value.clone();
        let (Some(Assignee::Agent { id }), Some(thread_id)) = (&task.assignee, &task.thread_id)
        else {
            return self.finished(ctx, written);
        };
        if same_agent(old, task.assignee.as_ref()) {
            return self.finished(ctx, written);
        }
        let at = self.now();
        let mut writer = Writer::new(self.store.begin()?, ctx, Right::Mail, at, None);
        let ws = ctx.workspace.clone();
        let agent = live_agent(writer.tx.as_ref(), &ws, id)?;
        let board = crate::items::live_board(writer.tx.as_ref(), &ws, &task.board_id)?;
        let key = key_of(&board, &task);
        let thread = match get::<Thread>(writer.tx.as_ref(), &ws, RecordKind::Thread, thread_id)? {
            Some(found) => found,
            None => {
                let subject: String = format!("{key} {}", task.title).chars().take(200).collect();
                let thread = Thread {
                    address: Address::thread(thread_id),
                    id: thread_id.clone(),
                    agent_id: agent.id.clone(),
                    subject,
                    forwarded_from: None,
                    created_at: at,
                    resolved_at: None,
                    seen: None,
                    key: None,
                };
                writer.create(crate::mail::thread_ref(&thread), &to_value(&thread))?;
                thread
            }
        };
        let body = brief(&board, &task, &key);
        write_message(
            &mut writer,
            ctx,
            &thread,
            crate::mail::clean_body(&body)?,
            None,
        )?;
        finish(self.events.as_ref(), &mut self.leases, writer)?;
        if !is_agent(&ctx.author, &agent) {
            self.events.wake(&agent.id, &thread.id);
        }
        self.finished(ctx, written)
    }

    /// A written task as it reads now, with its key and its agent's state.
    fn finished(&mut self, ctx: &Ctx, written: Written<Task>) -> Result<Written<Task>, CoreError> {
        let value = self.reread_task(ctx, &written.value.id)?;
        Ok(Written {
            value,
            change: written.change,
        })
    }

    /// Fills each task's key and, for a task with an agent, where the agent stands.
    pub(crate) fn fill_tasks(
        &mut self,
        ctx: &Ctx,
        board: &Board,
        tasks: &mut [Task],
    ) -> Result<(), CoreError> {
        let running = self.running_threads(ctx);
        let tx = self.store.begin()?;
        let ws = ctx.workspace.as_str();
        let mut comments = crate::comments::comments_of(tx.as_ref(), ws, &board.id)?;
        for task in tasks.iter_mut() {
            task.key = key_of(board, task);
            task.run = run_of(tx.as_ref(), ws, board, task, &running)?;
            task.comments = comments.remove(&task.id).unwrap_or_default();
        }
        Ok(())
    }
}

/// Where the agent of `task` stands, from the task's thread.
fn run_of(
    tx: &dyn Tx,
    ws: &str,
    board: &Board,
    task: &Task,
    running: &[String],
) -> Result<Option<RunState>, CoreError> {
    let (Some(Assignee::Agent { id }), Some(thread_id)) = (&task.assignee, &task.thread_id) else {
        return Ok(None);
    };
    let category = board
        .statuses
        .iter()
        .find(|status| status.id == task.status)
        .map(|status| status.category);
    if category.is_some_and(StatusCategory::is_closed) {
        return Ok(None);
    }
    let Ok(agent) = live_agent(tx, ws, id) else {
        return Ok(None);
    };
    let Some(thread) = get::<Thread>(tx, ws, RecordKind::Thread, thread_id)? else {
        return Ok(None);
    };
    if thread.agent_id != agent.id || thread.resolved_at.is_some() {
        return Ok(None);
    }
    if running.contains(&thread.id) {
        return Ok(Some(RunState::Working));
    }
    let messages = messages_of(tx, ws, &agent.id, &thread.id)?;
    Ok(Some(state(
        &agent,
        &thread,
        &messages,
        in_review(board, task),
    )))
}

/// The state of a thread that no run is reading now.
pub(crate) fn state(
    agent: &Agent,
    thread: &Thread,
    messages: &[Message],
    review: bool,
) -> RunState {
    let Some(last) = messages.last() else {
        return RunState::Queued;
    };
    if !is_agent(&last.author, agent) {
        return RunState::Queued;
    }
    let read = thread
        .seen
        .as_ref()
        .and_then(|seen| messages.iter().position(|message| &message.id == seen));
    let unread = messages
        .iter()
        .skip(read.map_or(0, |at| at + 1))
        .any(|message| !is_agent(&message.author, agent));
    if unread {
        RunState::Failed
    } else if review {
        RunState::Review
    } else {
        RunState::NeedsYou
    }
}

/// Whether the task is in the last started status of a board with more than one, like In Review.
fn in_review(board: &Board, task: &Task) -> bool {
    let started: Vec<&str> = board
        .statuses
        .iter()
        .filter(|status| status.category == StatusCategory::Started)
        .map(|status| status.id.as_str())
        .collect();
    started.len() > 1 && started.last() == Some(&task.status.as_str())
}

/// What an agent reads when it gets a task.
fn brief(board: &Board, task: &Task, key: &str) -> String {
    let status = board
        .statuses
        .iter()
        .find(|status| status.id == task.status)
        .map_or(task.status.as_str(), |status| status.name.as_str());
    let description = if task.description.trim().is_empty() {
        "(No description.)".to_owned()
    } else {
        task.description.clone()
    };
    format!(
        "You have a task on the taskboard \"{title}\": {key} {name}\n\
         {address} · status {status} · {priority}\n\n\
         {description}\n\n\
         Read it with the Morgan MCP (read {address}). Move it as you work with task_move \
         (the statuses are in read of the board) and keep its description current with task_update. \
         What you answer here shows on the task.",
        title = board.title,
        name = task.title,
        address = task.address,
        priority = priority_word(task.priority),
    )
}
