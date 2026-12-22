//! Boards, reading by address, and opening.

use std::collections::{HashMap, HashSet};

use morgan_protocol::{
    Addendum, Address, Board, BoardContent, Comment, Diagram, Item, Kind, Layout, Line, Note,
    Project, Task, Written,
};

use crate::items::{self, live_board, live_diagrams, live_lines, live_notes, stored_board};
use crate::writer::{Writer, finish};
use crate::{Core, CoreError, Ctx, RecordKind, RecordRef};

const TITLE_MAX: usize = 200;

impl Core {
    /// Live boards, most recently opened or created first.
    pub fn list_boards(&mut self, ctx: &Ctx) -> Result<Vec<Board>, CoreError> {
        let tx = self.store.begin()?;
        let opened: HashMap<String, i64> = tx.opened(&ctx.workspace)?.into_iter().collect();
        let mut boards: Vec<Board> =
            items::all(tx.as_ref(), &ctx.workspace, RecordKind::Board, None)?;
        boards.retain(|board| board.archived_at.is_none());
        for board in &mut boards {
            board.opened_at = opened.get(&board.id).copied();
        }
        boards.sort_by_key(|board| {
            std::cmp::Reverse(board.opened_at.unwrap_or(0).max(board.created_at))
        });
        Ok(boards)
    }

    pub fn create_board(
        &mut self,
        ctx: &Ctx,
        title: &str,
        layout: Layout,
    ) -> Result<Written<Board>, CoreError> {
        let title = clean_title(title)?;
        let at = self.now();
        let id = crate::new_id();
        let prefix = match layout {
            Layout::Whiteboard => String::new(),
            Layout::Taskboard => crate::statuses::prefix_from(&title),
        };
        let board = Board {
            address: Address::board(&id),
            id: id.clone(),
            title,
            layout,
            statuses: match layout {
                Layout::Whiteboard => Vec::new(),
                Layout::Taskboard => crate::statuses::default_statuses(),
            },
            prefix,
            created_at: at,
            opened_at: None,
            archived_at: None,
        };
        let right = self.right(ctx, at)?;
        let mut writer = Writer::new(self.store.begin()?, ctx, right, at, None);
        writer.create(
            RecordRef {
                kind: RecordKind::Board,
                id: &id,
                board: &id,
            },
            &stored_board(&board),
        )?;
        let change = finish(self.events.as_ref(), &mut self.leases, writer)?;
        Ok(Written {
            value: board,
            change,
        })
    }

    pub fn rename_board(
        &mut self,
        ctx: &Ctx,
        id: &str,
        title: &str,
    ) -> Result<Written<Board>, CoreError> {
        let title = clean_title(title)?;
        let at = self.now();
        let right = self.right(ctx, at)?;
        let mut writer = Writer::new(self.store.begin()?, ctx, right, at, None);
        let old = live_board(writer.tx.as_ref(), &ctx.workspace, id)?;
        let new = Board {
            title,
            ..old.clone()
        };
        writer.update(
            RecordRef {
                kind: RecordKind::Board,
                id,
                board: id,
            },
            &stored_board(&old),
            &stored_board(&new),
        )?;
        let change = finish(self.events.as_ref(), &mut self.leases, writer)?;
        Ok(Written { value: new, change })
    }

    /// A live board with its notes and lines, recorded as opened now.
    pub fn open_board(&mut self, ctx: &Ctx, id: &str) -> Result<BoardContent, CoreError> {
        let at = self.now();
        let mut tx = self.store.begin()?;
        live_board(tx.as_ref(), &ctx.workspace, id)?;
        tx.set_opened(&ctx.workspace, id, at)?;
        let mut content = board_content(tx.as_ref(), &ctx.workspace, id)?;
        tx.commit()?;
        self.fill_tasks(ctx, &content.board, &mut content.tasks)?;
        Ok(content)
    }

    /// Any item by its address. Archived items still answer, with `archivedAt` set.
    pub fn read(&mut self, ctx: &Ctx, uri: &str) -> Result<Item, CoreError> {
        let address: Address = uri
            .parse()
            .map_err(|error: morgan_protocol::AddressError| {
                CoreError::invalid(error.to_string())
            })?;
        let tx = self.store.begin()?;
        let ws = ctx.workspace.as_str();
        let missing = || CoreError::not_found(uri.to_owned());
        let item = match address.kind {
            Kind::Board => {
                items::get::<Board>(tx.as_ref(), ws, RecordKind::Board, &address.id)?
                    .ok_or_else(missing)?;
                let mut content = board_content(tx.as_ref(), ws, &address.id)?;
                drop(tx);
                self.fill_tasks(ctx, &content.board, &mut content.tasks)?;
                return Ok(Item::Board(content));
            }
            Kind::Task => {
                let task = items::get::<Task>(tx.as_ref(), ws, RecordKind::Task, &address.id)?
                    .ok_or_else(missing)?;
                let board =
                    items::get::<Board>(tx.as_ref(), ws, RecordKind::Board, &task.board_id)?
                        .ok_or_else(missing)?;
                drop(tx);
                let mut tasks = vec![task];
                self.fill_tasks(ctx, &board, &mut tasks)?;
                return Ok(Item::Task(tasks.remove(0)));
            }
            Kind::Note => {
                let mut note = items::get::<Note>(tx.as_ref(), ws, RecordKind::Note, &address.id)?
                    .ok_or_else(missing)?;
                note.addenda = crate::addenda::of_note(tx.as_ref(), ws, &note)?;
                Item::Note(note)
            }
            Kind::Comment => Item::Comment(
                items::get::<Comment>(tx.as_ref(), ws, RecordKind::Comment, &address.id)?
                    .ok_or_else(missing)?,
            ),
            Kind::Addendum => Item::Addendum(
                items::get::<Addendum>(tx.as_ref(), ws, RecordKind::Addendum, &address.id)?
                    .ok_or_else(missing)?,
            ),
            Kind::Line => Item::Line(
                items::get::<Line>(tx.as_ref(), ws, RecordKind::Line, &address.id)?
                    .ok_or_else(missing)?,
            ),
            Kind::Change => Item::Change(tx.change(ws, &address.id)?.ok_or_else(missing)?),
            Kind::Diagram => Item::Diagram(
                items::get::<Diagram>(tx.as_ref(), ws, RecordKind::Diagram, &address.id)?
                    .ok_or_else(missing)?,
            ),
            Kind::Agent | Kind::Thread | Kind::Message | Kind::Request => {
                crate::mail::read(tx.as_ref(), ws, &address)?.ok_or_else(missing)?
            }
            Kind::Project => Item::Project(
                items::get::<Project>(tx.as_ref(), ws, RecordKind::Project, &address.id)?
                    .ok_or_else(missing)?,
            ),
        };
        Ok(item)
    }
}

pub(crate) fn board_content(
    tx: &dyn crate::Tx,
    ws: &str,
    id: &str,
) -> Result<BoardContent, CoreError> {
    let mut board: Board = items::get(tx, ws, RecordKind::Board, id)?
        .ok_or_else(|| CoreError::not_found(format!("Board {id}")))?;
    board.opened_at = tx
        .opened(ws)?
        .into_iter()
        .find(|(board_id, _)| board_id == id)
        .map(|(_, at)| at);
    let mut notes = live_notes(tx, ws, id)?;
    crate::addenda::attach(tx, ws, id, &mut notes)?;
    let live: HashSet<&str> = notes.iter().map(|note| note.id.as_str()).collect();
    let lines = live_lines(tx, ws, id)?
        .into_iter()
        .filter(|line| live.contains(line.from.as_str()) && live.contains(line.to.as_str()))
        .collect();
    let diagrams = live_diagrams(tx, ws, id)?;
    let mut tasks = items::live_tasks(tx, ws, id)?;
    let rank = |status: &str| {
        board
            .statuses
            .iter()
            .position(|known| known.id == status)
            .unwrap_or(usize::MAX)
    };
    tasks.sort_by(|a, b| (rank(&a.status), &a.order).cmp(&(rank(&b.status), &b.order)));
    for task in &mut tasks {
        task.key = crate::task_runs::key_of(&board, task);
    }
    Ok(BoardContent {
        board,
        notes,
        lines,
        diagrams,
        tasks,
    })
}

fn clean_title(title: &str) -> Result<String, CoreError> {
    let title = title.trim();
    if title.chars().count() > TITLE_MAX {
        return Err(CoreError::invalid(format!(
            "The title is longer than {TITLE_MAX} characters"
        )));
    }
    Ok(if title.is_empty() {
        "Untitled".to_owned()
    } else {
        title.to_owned()
    })
}
