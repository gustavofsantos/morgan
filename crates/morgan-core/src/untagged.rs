//! Untagged items: boards, docs and post-its with no active tag, for the Untagged view and
//! `tags.untagged`. Taggings hold only active tags (see `indexer.rs`), so an item whose only tags
//! are archived counts as untagged.

use automerge::ROOT;

use crate::board::{Board, Content, TrackedDoc, is_archived};
use crate::board_log::{self, resolve::Record};
use crate::tags::TaggedItem;
use crate::{Result, Store, replay_doc};

impl Store {
    /// Active boards, docs and post-its with no active tag. Boards come first, then docs and
    /// post-its, each group by id. Archived items are left out.
    pub fn untagged_items(&mut self) -> Result<Vec<TaggedItem>> {
        self.catch_up_index()?;
        let candidates: Vec<(String, String)> = {
            let mut statement = self.conn.prepare(&format!(
                "SELECT d.id, d.kind FROM docs d
                 WHERE d.kind IN {}
                   AND NOT EXISTS (SELECT 1 FROM taggings t WHERE t.target_id = d.id)
                   AND NOT EXISTS (SELECT 1 FROM board_ops b WHERE b.board_id = d.id)
                 ORDER BY d.kind, d.id",
                crate::components::item_kinds_sql()
            ))?;
            statement
                .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
                .collect::<std::result::Result<_, _>>()?
        };
        let mut items = self.untagged_op_boards()?;
        for (target_id, target_kind) in candidates {
            let doc = replay_doc(&self.conn, &target_id)?;
            let tracked = TrackedDoc::loaded(target_id.clone(), doc);
            let title = if target_kind == "board" {
                let board = Board { tracked };
                if board.archived_at().is_some() {
                    continue;
                }
                board.title()
            } else {
                if is_archived(tracked.doc(), &ROOT) {
                    continue;
                }
                Content { tracked }.title()
            };
            items.push(TaggedItem {
                target_id,
                target_kind,
                title,
            });
        }
        items.sort_by(|a, b| (&a.target_kind, &a.target_id).cmp(&(&b.target_kind, &b.target_id)));
        Ok(items)
    }

    /// Active op-log boards with no active tag, read from their `board` record.
    fn untagged_op_boards(&self) -> Result<Vec<TaggedItem>> {
        let ids: Vec<String> = {
            let mut statement = self.conn.prepare(
                "SELECT DISTINCT b.board_id FROM board_ops b
                 WHERE NOT EXISTS (SELECT 1 FROM taggings t WHERE t.target_id = b.board_id)",
            )?;
            statement
                .query_map([], |row| row.get(0))?
                .collect::<std::result::Result<_, _>>()?
        };
        let mut items = Vec::new();
        for id in ids {
            let Some(record) = board_log::tags::board_record(&self.conn, &id)? else {
                continue;
            };
            if is_archived_record(&record) {
                continue;
            }
            items.push(TaggedItem {
                title: board_log::tags::title(&record),
                target_id: id,
                target_kind: "board".to_owned(),
            });
        }
        Ok(items)
    }
}

fn is_archived_record(record: &Record) -> bool {
    record.get("archived_at").is_some_and(|at| !at.is_null())
}
