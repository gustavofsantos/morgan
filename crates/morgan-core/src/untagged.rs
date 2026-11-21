//! Untagged items: boards, docs and post-its with no active tag, for the Untagged view and
//! `tags.untagged`. Taggings hold only active tags (see `indexer.rs`), so an item whose only tags
//! are archived counts as untagged.

use automerge::ROOT;

use crate::board::{Board, Content, TrackedDoc, is_archived};
use crate::tags::TaggedItem;
use crate::{Result, Store, replay_doc};

impl Store {
    /// Active boards, docs and post-its with no active tag. Boards come first, then docs and
    /// post-its, each group by id. Archived items are left out.
    pub fn untagged_items(&mut self) -> Result<Vec<TaggedItem>> {
        self.catch_up_index()?;
        let candidates: Vec<(String, String)> = {
            let mut statement = self.conn.prepare(
                "SELECT d.id, d.kind FROM docs d
                 WHERE d.kind IN ('board', 'doc', 'postit')
                   AND NOT EXISTS (SELECT 1 FROM taggings t WHERE t.target_id = d.id)
                 ORDER BY d.kind, d.id",
            )?;
            statement
                .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
                .collect::<std::result::Result<_, _>>()?
        };
        let mut items = Vec::new();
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
        Ok(items)
    }
}
