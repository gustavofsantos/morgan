//! One entry point for shells: a [`Command`] in, its JSON result out.

use morgan_protocol::Command;
use serde::Serialize;
use serde_json::Value;

use crate::{Core, CoreError, Ctx};

impl Core {
    pub fn execute(&mut self, ctx: &Ctx, command: Command) -> Result<Value, CoreError> {
        match command {
            Command::ListBoards => json(self.list_boards(ctx)),
            Command::CreateBoard { title, layout } => json(self.create_board(ctx, &title, layout)),
            Command::RenameBoard { board, title } => json(self.rename_board(ctx, &board, &title)),
            Command::ArchiveBoard { board } => {
                json(self.archive(ctx, &morgan_protocol::Address::board(&board)))
            }
            Command::OpenBoard { board } => json(self.open_board(ctx, &board)),
            Command::Read { uri } => json(self.read(ctx, &uri)),
            Command::CreateNote { board, note } => json(self.create_note(ctx, &board, note)),
            Command::UpdateNote { note, patch } => json(self.update_note(ctx, &note, patch)),
            Command::CreateLine { board, from, to } => {
                json(self.create_line(ctx, &board, &from, &to))
            }
            Command::MoveNote {
                note,
                column,
                index,
            } => json(self.move_note(ctx, &note, &column, index)),
            Command::SendNote { note, board } => json(self.send_note(ctx, &note, &board)),
            Command::RenameColumn {
                board,
                column,
                name,
            } => json(self.rename_column(ctx, &board, &column, &name)),
            Command::Archive { uri } => json(self.archive(ctx, &uri)),
            Command::AddAddendum { note, text } => json(self.add_addendum(ctx, &note, &text)),
            Command::RemoveAddendum { addendum } => json(self.remove_addendum(ctx, &addendum)),
            Command::Undo { change } => json(self.undo(ctx, &change)),
            Command::Revert { changes } => json(self.revert(ctx, &changes)),
            Command::ListWorks => json(Ok::<_, CoreError>(self.works(ctx))),
            Command::Search { query, board } => json(self.search(ctx, &query, board.as_deref())),
            Command::Previews => json(self.previews(ctx)),
            Command::Recents => json(self.recents(ctx)),
            Command::Settings => json(self.settings(ctx)),
            Command::Export => json(self.export(ctx)),
        }
    }
}

fn json(result: Result<impl Serialize, CoreError>) -> Result<Value, CoreError> {
    result.map(|value| crate::items::to_value(&value))
}
