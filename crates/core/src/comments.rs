//! Comments on tasks, as Linear's: Markdown by the person or an agent, oldest first under the task.
//! Each is its own record on the task's board, so writing or removing one never touches the task and
//! has its own Undo. Only its author edits a comment; the person removes any, an agent only its own.
//! A comment wakes nobody: talking to a task's agent happens in its thread.

use std::collections::HashMap;

use morgan_protocol::{Address, Author, Comment, Task, Written};

use crate::items::{all, get, live_board, to_value};
use crate::writer::{Writer, finish};
use crate::{Core, CoreError, Ctx, RecordKind, RecordRef, Tx};

const BODY_MAX: usize = 20_000;

impl Core {
    /// Comments on a live task. An agent needs the write token of the task's board, but not the task:
    /// another agent working on the task does not block it.
    pub fn add_comment(
        &mut self,
        ctx: &Ctx,
        task: &str,
        body: &str,
    ) -> Result<Written<Comment>, CoreError> {
        let body = clean_body(body)?;
        let at = self.now();
        let right = self.right(ctx, at)?;
        let mut writer = Writer::new(self.store.begin()?, ctx, right, at, None);
        let found = get::<Task>(writer.tx.as_ref(), &ctx.workspace, RecordKind::Task, task)?
            .filter(|task| task.archived_at.is_none())
            .ok_or_else(|| CoreError::not_found(format!("A tarefa {task}")))?;
        live_board(writer.tx.as_ref(), &ctx.workspace, &found.board_id)?;
        let id = crate::new_id();
        let comment = Comment {
            address: Address::comment(&id),
            id: id.clone(),
            task_id: found.id.clone(),
            board_id: found.board_id.clone(),
            body,
            author: ctx.author.clone(),
            created_at: at,
            edited_at: None,
            archived_at: None,
        };
        writer.create(comment_ref(&comment), &to_value(&comment))?;
        let change = finish(self.events.as_ref(), &mut self.leases, writer)?;
        Ok(Written {
            value: comment,
            change,
        })
    }

    /// Rewrites a comment. Only its author does: the person their own, an agent its own.
    pub fn update_comment(
        &mut self,
        ctx: &Ctx,
        id: &str,
        body: &str,
    ) -> Result<Written<Comment>, CoreError> {
        let body = clean_body(body)?;
        let at = self.now();
        let right = self.right(ctx, at)?;
        let mut writer = Writer::new(self.store.begin()?, ctx, right, at, None);
        let old = live_comment(writer.tx.as_ref(), &ctx.workspace, id)?;
        if ctx.author != old.author {
            return Err(CoreError::NotAuthor(format!(
                "este comentário é {}; só quem escreveu um comentário o muda",
                whose(&old.author)
            )));
        }
        let new = Comment {
            body,
            edited_at: Some(at),
            ..old.clone()
        };
        writer.update(comment_ref(&new), &to_value(&old), &to_value(&new))?;
        let change = finish(self.events.as_ref(), &mut self.leases, writer)?;
        Ok(Written { value: new, change })
    }

    /// Archives a comment. The person removes any; an agent only the ones it wrote.
    pub fn remove_comment(&mut self, ctx: &Ctx, id: &str) -> Result<Written<Comment>, CoreError> {
        let at = self.now();
        let right = self.right(ctx, at)?;
        let mut writer = Writer::new(self.store.begin()?, ctx, right, at, None);
        let old = live_comment(writer.tx.as_ref(), &ctx.workspace, id)?;
        if ctx.author != Author::Person && ctx.author != old.author {
            return Err(CoreError::NotAuthor(format!(
                "este comentário é {}; um agente só remove os comentários que escreveu",
                whose(&old.author)
            )));
        }
        let new = Comment {
            archived_at: Some(at),
            ..old.clone()
        };
        writer.update(comment_ref(&new), &to_value(&old), &to_value(&new))?;
        let change = finish(self.events.as_ref(), &mut self.leases, writer)?;
        Ok(Written { value: new, change })
    }
}

fn live_comment(tx: &dyn Tx, ws: &str, id: &str) -> Result<Comment, CoreError> {
    get::<Comment>(tx, ws, RecordKind::Comment, id)?
        .filter(|comment| comment.archived_at.is_none())
        .ok_or_else(|| CoreError::not_found(format!("O comentário {id}")))
}

fn comment_ref(comment: &Comment) -> RecordRef<'_> {
    RecordRef {
        kind: RecordKind::Comment,
        id: &comment.id,
        board: &comment.board_id,
    }
}

fn whose(author: &Author) -> String {
    match author {
        Author::Person => "da pessoa".to_owned(),
        Author::Agent { name } => format!("de {name}"),
    }
}

fn clean_body(body: &str) -> Result<String, CoreError> {
    let body = body.trim();
    let count = body.chars().count();
    if count == 0 || count > BODY_MAX {
        return Err(CoreError::invalid(format!(
            "Um comentário tem de 1 a {BODY_MAX} caracteres"
        )));
    }
    Ok(body.to_owned())
}

/// The live comments of a board, by task, oldest first.
pub(crate) fn comments_of(
    tx: &dyn Tx,
    ws: &str,
    board: &str,
) -> Result<HashMap<String, Vec<Comment>>, CoreError> {
    let mut by_task: HashMap<String, Vec<Comment>> = HashMap::new();
    let found: Vec<Comment> = all(tx, ws, RecordKind::Comment, Some(board))?;
    for comment in found.into_iter().filter(|c| c.archived_at.is_none()) {
        by_task
            .entry(comment.task_id.clone())
            .or_default()
            .push(comment);
    }
    for list in by_task.values_mut() {
        list.sort_by(|a, b| (a.created_at, &a.id).cmp(&(b.created_at, &b.id)));
    }
    Ok(by_task)
}
