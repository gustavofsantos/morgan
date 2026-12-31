//! What reading gives back.

use morgan_issues_model::{
    Actor, Board, BoardSummary, BoardView, Card, ColumnMark, ColumnView, HistoryEntry, Issue,
    IssueKey, IssueView, ProjectSummary, Read, Reply,
};

use crate::boards::find;
use crate::tokens::Leases;
use crate::{Core, CoreError, Tx};

impl Core {
    pub(crate) fn read(&mut self, read: Read) -> Result<Reply, CoreError> {
        let tx = self.store.begin()?;
        let tx = tx.as_ref();
        match read {
            Read::Boards => boards(tx).map(Reply::Boards),
            Read::Board(id) => board_view(tx, &id, &self.leases).map(Reply::Board),
            Read::Issue(key) => {
                issue_view(tx, key, &self.leases).map(|view| Reply::Issue(Box::new(view)))
            }
            Read::Archived => archived(tx, &self.leases).map(Reply::Issues),
            Read::Search(text) => search(tx, &text, &self.leases).map(Reply::Issues),
            Read::RelationTypes => Ok(Reply::RelationTypes(tx.relation_types()?)),
            Read::Projects => projects(tx).map(Reply::Projects),
            Read::Settings => Ok(Reply::Settings(tx.settings()?.unwrap_or_default())),
            Read::Workspaces => Ok(Reply::Workspaces(tx.workspaces()?)),
            Read::Whiteboards => crate::whiteboards::summaries(tx).map(Reply::Whiteboards),
            Read::Whiteboard(id) => {
                crate::whiteboards::find(tx, &id).map(|found| Reply::Whiteboard(Box::new(found)))
            }
        }
    }
}

/// The issues that are not set aside.
fn seen(tx: &dyn Tx) -> Result<Vec<Issue>, CoreError> {
    let mut issues = tx.issues()?;
    issues.retain(|issue| !issue.archived);
    Ok(issues)
}

fn archived(tx: &dyn Tx, leases: &Leases) -> Result<Vec<Card>, CoreError> {
    let boards = tx.boards()?;
    let mut issues = tx.issues()?;
    issues.retain(|issue| issue.archived);
    issues
        .into_iter()
        .map(|issue| card(tx, issue, &boards, leases))
        .collect()
}

fn boards(tx: &dyn Tx) -> Result<Vec<BoardSummary>, CoreError> {
    let issues = seen(tx)?;
    let count = |board: &Board| issues.iter().filter(|i| i.board == board.id).count();
    Ok(tx
        .boards()?
        .into_iter()
        .map(|board| summary(count(&board), board))
        .collect())
}

fn projects(tx: &dyn Tx) -> Result<Vec<ProjectSummary>, CoreError> {
    let issues = seen(tx)?;
    let count = |id: &str| {
        issues
            .iter()
            .filter(|issue| issue.project.as_deref() == Some(id))
            .count()
    };
    Ok(tx
        .projects()?
        .into_iter()
        .map(|project| ProjectSummary {
            issue_count: count(&project.id),
            id: project.id,
            name: project.name,
            color: project.color,
            setup: project.setup,
        })
        .collect())
}

fn summary(issue_count: usize, board: Board) -> BoardSummary {
    BoardSummary {
        issue_count,
        id: board.id,
        name: board.name,
        purpose: board.purpose,
        create_when: board.create_when,
        new_issues_start_in: board.intake,
        done_column: board.done,
    }
}

fn card(tx: &dyn Tx, issue: Issue, boards: &[Board], leases: &Leases) -> Result<Card, CoreError> {
    // What the owner says after a question answers it.
    let comments = tx.comments(issue.key)?;
    let mut unanswered = comments
        .iter()
        .rev()
        .take_while(|said| said.author != Actor::Owner);
    let asks = unanswered.any(|said| !said.answers.is_empty());
    let board = boards.iter().find(|board| board.id == issue.board);
    Ok(Card {
        asks,
        mark: board.map_or_else(ColumnMark::default, |b| b.mark_of(&issue.column)),
        held_by: leases.holder(issue.key).map(str::to_owned),
        key: issue.key,
        title: issue.title,
        board: issue.board,
        column: issue.column,
        priority: issue.priority,
        project: issue.project,
        moved_at: issue.moved_at,
    })
}

fn board_view(tx: &dyn Tx, id: &str, leases: &Leases) -> Result<BoardView, CoreError> {
    let board = find(tx, id)?;
    let mut issues = seen(tx)?;
    issues.retain(|issue| issue.board == board.id);
    issues.sort_by_key(|issue| (issue.priority, issue.moved_at, issue.key));
    let here = std::slice::from_ref(&board);
    let columns = board
        .columns
        .iter()
        .map(|column| {
            let cards = issues
                .iter()
                .filter(|issue| issue.column == column.id)
                .map(|issue| card(tx, issue.clone(), here, leases))
                .collect::<Result<_, _>>()?;
            Ok(ColumnView {
                cards,
                id: column.id.clone(),
                name: column.name.clone(),
                purpose: column.purpose.clone(),
                enter_when: column.enter_when.clone(),
                leave_when: column.leave_when.clone(),
                requires_comment: column.requires_comment,
                agents_can_move_here: column.agents_can_move_here,
                mark: board.mark_of(&column.id),
                chosen_mark: column.mark,
            })
        })
        .collect::<Result<_, CoreError>>()?;
    Ok(BoardView {
        id: board.id,
        name: board.name,
        purpose: board.purpose,
        create_when: board.create_when,
        new_issues_start_in: board.intake,
        done_column: board.done,
        columns,
    })
}

fn issue_view(tx: &dyn Tx, key: IssueKey, leases: &Leases) -> Result<IssueView, CoreError> {
    let issue = tx.issue(key)?.ok_or(CoreError::NoIssue(key))?;
    let comments = tx.comments(key)?.into_iter().map(|comment| HistoryEntry {
        comment: Some(comment.id),
        author: comment.author,
        at: comment.created_at,
        text: comment.body,
        answers: comment.answers,
    });
    Ok(IssueView {
        key,
        archived: issue.archived,
        held_by: leases.holder(key).map(str::to_owned),
        title: issue.title,
        board: issue.board,
        column: issue.column,
        priority: issue.priority,
        project: issue.project,
        description: issue.description,
        relations: crate::relations::seen_from(tx, key)?,
        comments: comments.collect(),
        history: tx.history(key)?,
    })
}

/// Issues whose key, title, description or comments hold the text.
fn search(tx: &dyn Tx, text: &str, leases: &Leases) -> Result<Vec<Card>, CoreError> {
    let wanted = text.trim().to_lowercase();
    let holds = |text: &str| text.to_lowercase().contains(&wanted);
    let mut found = Vec::new();
    let boards = tx.boards()?;
    for issue in seen(tx)? {
        let written = holds(&issue.key.to_string())
            || holds(&issue.title)
            || holds(&issue.description)
            || tx.comments(issue.key)?.iter().any(|said| holds(&said.body));
        if written {
            found.push(card(tx, issue, &boards, leases)?);
        }
    }
    Ok(found)
}
