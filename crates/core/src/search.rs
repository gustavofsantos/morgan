//! Search: every word of the query, in any order, ignoring case and accents, in board titles, notes
//! and tasks (by key, title and description).

use std::collections::HashMap;

use morgan_protocol::{Note, NoteHit, SearchResults, TaskHit};

use crate::items::{live_notes, live_tasks};
use crate::{Core, CoreError, Ctx};

const MAX_BOARDS: usize = 20;
const MAX_NOTES: usize = 50;

impl Core {
    pub fn search(
        &mut self,
        ctx: &Ctx,
        query: &str,
        here: Option<&str>,
    ) -> Result<SearchResults, CoreError> {
        let words: Vec<String> = fold(query).split_whitespace().map(str::to_owned).collect();
        if words.is_empty() {
            return Ok(SearchResults::default());
        }
        let mut boards = self.list_boards(ctx)?;
        // The current board first, then the others as Início orders them.
        boards.sort_by_key(|board| Some(board.id.as_str()) != here);
        let tx = self.store.begin()?;
        let ws = &ctx.workspace;
        let titles: HashMap<String, String> = boards
            .iter()
            .map(|board| (board.id.clone(), board.title.clone()))
            .collect();
        let mut notes = Vec::new();
        let mut tasks = Vec::new();
        for board in &boards {
            for mut task in live_tasks(tx.as_ref(), ws, &board.id)? {
                task.key = crate::task_runs::key_of(board, &task);
                let text = format!("{} {} {}", task.key, task.title, task.description);
                if tasks.len() < MAX_NOTES && matches(&text, &words) {
                    tasks.push(TaskHit {
                        board_title: board.title.clone(),
                        task,
                    });
                }
            }
            let mut found: Vec<Note> = live_notes(tx.as_ref(), ws, &board.id)?
                .into_iter()
                .filter(|note| matches(&note.text, &words))
                .collect();
            found.sort_by(|a, b| b.z.total_cmp(&a.z));
            notes.extend(found.into_iter().map(|note| NoteHit {
                board_title: titles.get(&note.board_id).cloned().unwrap_or_default(),
                note,
            }));
            if notes.len() >= MAX_NOTES {
                break;
            }
        }
        notes.truncate(MAX_NOTES);
        drop(tx);
        boards.retain(|board| matches(&board.title, &words));
        boards.truncate(MAX_BOARDS);
        Ok(SearchResults {
            boards,
            notes,
            tasks,
        })
    }
}

fn matches(text: &str, words: &[String]) -> bool {
    let text = fold(text);
    words.iter().all(|word| text.contains(word.as_str()))
}

/// Lower case without accents, so "Política" matches "politica".
pub(crate) fn fold(text: &str) -> String {
    text.chars()
        .flat_map(char::to_lowercase)
        .map(|c| match c {
            'á' | 'à' | 'â' | 'ã' | 'ä' | 'å' => 'a',
            'é' | 'è' | 'ê' | 'ë' => 'e',
            'í' | 'ì' | 'î' | 'ï' => 'i',
            'ó' | 'ò' | 'ô' | 'õ' | 'ö' => 'o',
            'ú' | 'ù' | 'û' | 'ü' => 'u',
            'ç' => 'c',
            'ñ' => 'n',
            other => other,
        })
        .collect()
}
