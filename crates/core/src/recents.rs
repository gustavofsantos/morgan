//! What the person wrote last, for ⌘K with nothing typed.

use std::collections::HashMap;

use morgan_protocol::{Note, RecentNote};

use crate::items;
use crate::{Core, CoreError, Ctx, RecordKind};

const MAX_RECENTS: usize = 4;

impl Core {
    pub fn recents(&mut self, ctx: &Ctx) -> Result<Vec<RecentNote>, CoreError> {
        let titles: HashMap<String, String> = self
            .list_boards(ctx)?
            .into_iter()
            .map(|board| (board.id, board.title))
            .collect();
        let tx = self.store.begin()?;
        let ws = &ctx.workspace;
        let mut recents = Vec::new();
        for (id, touched_at) in tx.touched(ws)? {
            let Some(note) = items::get::<Note>(tx.as_ref(), ws, RecordKind::Note, &id)? else {
                continue;
            };
            // Removed notes, and notes of removed boards, are not offered.
            let Some(board_title) = titles.get(&note.board_id).cloned() else {
                continue;
            };
            if note.archived_at.is_none() {
                recents.push(RecentNote {
                    note,
                    board_title,
                    touched_at,
                });
            }
            if recents.len() == MAX_RECENTS {
                break;
            }
        }
        Ok(recents)
    }
}
