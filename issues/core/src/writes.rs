//! Every write goes through here: who is writing is checked, then one transaction is committed.

use morgan_issues_model::{Auth, HistoryEntry, IssueKey, Reply, Scope, WhiteboardWrite, Write};

use crate::moves::Move;
use crate::rights::Writer;
use crate::{Core, CoreError, Tx};

/// One write being made.
pub(crate) struct Writing<'a> {
    pub tx: Box<dyn Tx + 'a>,
    pub writer: Writer,
    pub now: u64,
    /// The issue the write touched, which the writer's token comes to hold.
    pub touched: Option<IssueKey>,
}

impl Writing<'_> {
    /// Notes in the issue's history what was done.
    pub(crate) fn record(&mut self, key: IssueKey, text: String) -> Result<(), CoreError> {
        self.touched = Some(key);
        let entry = HistoryEntry {
            comment: None,
            author: self.writer.actor(),
            at: self.now,
            text,
            answers: Vec::new(),
        };
        Ok(self.tx.add_history(key, &entry)?)
    }
}

impl Writing<'_> {
    /// Keeps what was written, and says which lease it renews and the issue it touched.
    fn commit(self) -> Result<(Option<String>, Option<IssueKey>), CoreError> {
        let token = self.writer.token().map(str::to_owned);
        self.tx.commit()?;
        Ok((token, self.touched))
    }
}

impl Core {
    /// What a write that was kept does to the tokens.
    fn settle(
        &mut self,
        token: Option<String>,
        key: Option<IssueKey>,
        removed: Option<Scope>,
        now: u64,
    ) {
        if let Some(scope) = removed {
            self.leases.release_scope(&scope);
        }
        if let Some(token) = token {
            self.leases.renew(&token, key, now);
        }
    }

    pub(crate) fn write(
        &mut self,
        auth: &Auth,
        write: Write,
        now: u64,
    ) -> Result<Reply, CoreError> {
        let writer = Writer::new(auth, &self.leases)?;
        let mut writing = Writing {
            tx: self.store.begin()?,
            writer,
            now,
            touched: None,
        };
        let removed = gone(&write);
        let done = match write {
            Write::CreateIssue(draft) => writing.create_issue(&draft)?,
            Write::MoveIssue {
                issue,
                board,
                column,
                comment,
            } => {
                let to = Move {
                    board: board.as_deref(),
                    column: &column,
                    comment: comment.as_ref(),
                };
                writing.move_issue(issue, &to, &self.leases)?
            }
            Write::Comment { issue, comment } => writing.comment(issue, &comment, &self.leases)?,
            Write::EditIssue { issue, patch } => writing.edit_issue(issue, &patch, &self.leases)?,
            Write::ArchiveIssue { issue, archived } => {
                writing.archive_issue(issue, archived, &self.leases)?
            }
            Write::DeleteIssue(issue) => writing.delete_issue(issue)?,
            Write::Relate {
                issue,
                relation,
                other,
            } => writing.relate(issue, &relation, other, &self.leases)?,
            Write::Unrelate {
                issue,
                relation,
                other,
            } => writing.unrelate(issue, &relation, other, &self.leases)?,
            Write::AddRelationType { name, inverse } => {
                writing.add_relation_type(&name, &inverse)?
            }
            Write::RenameRelationType { id, name, inverse } => {
                writing.rename_relation_type(&id, &name, &inverse)?
            }
            Write::RemoveRelationType(id) => writing.remove_relation_type(&id)?,
            Write::CreateProject { name, color } => writing.create_project(&name, color)?,
            Write::EditProject {
                project,
                name,
                color,
            } => writing.edit_project(&project, name.as_deref(), color)?,
            Write::RemoveProject(id) => writing.remove_project(&id)?,
            Write::ConfigureProject { project, setup } => {
                writing.configure_project(&project, &setup)?
            }
            Write::SaveSettings(settings) => writing.save_settings(&settings)?,
            Write::CreateBoard { name, patch } => writing.create_board(&name, &patch)?,
            Write::EditBoard { board, patch } => writing.edit_board(&board, &patch)?,
            Write::RemoveBoard { board, move_to } => {
                writing.remove_board(&board, move_to.as_deref())?
            }
            Write::AddColumn { board, name, patch } => writing.add_column(&board, &name, &patch)?,
            Write::EditColumn {
                board,
                column,
                patch,
            } => writing.edit_column(&board, &column, &patch)?,
            Write::RemoveColumn {
                board,
                column,
                move_to,
            } => writing.remove_column(&board, &column, move_to.as_deref())?,
            Write::Whiteboard(write) => writing.whiteboard(write)?,
        };
        let (token, key) = writing.commit()?;
        self.settle(token, key, removed, now);
        Ok(Reply::Done(done))
    }
}

/// The whiteboard a write takes away.
fn gone(write: &Write) -> Option<Scope> {
    if let Write::Whiteboard(WhiteboardWrite::Remove(id)) = write {
        return Some(Scope::Whiteboard(id.clone()));
    }
    None
}
