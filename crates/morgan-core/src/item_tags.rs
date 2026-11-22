//! Every active tag on every item in one query, for the node chips on a board and Home's tag
//! column. Reads the same derived `taggings` and `tag_paths` tables as `tags_of`, so merges are
//! resolved and archived tags are left out.

use rusqlite::Result as SqlResult;
use serde::Serialize;

use crate::{Result, Store};

/// One tag on one item: a board, doc or post-it (a doc or post-it takes its content id).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ItemTag {
    pub target_id: String,
    /// The tag id.
    pub id: String,
    /// The tag's full path, such as `orders/returns`.
    pub path: String,
}

impl Store {
    /// All active item tags, grouped by item (`target_id`), each group sorted by path.
    pub fn item_tags(&mut self) -> Result<Vec<ItemTag>> {
        self.catch_up_index()?;
        let mut statement = self.conn.prepare(
            "SELECT t.target_id, p.tag_id, p.path FROM taggings t
             JOIN tag_paths p ON p.tag_id = t.tag_id
             ORDER BY t.target_id, p.path",
        )?;
        let rows = statement
            .query_map([], |row| {
                Ok(ItemTag {
                    target_id: row.get(0)?,
                    id: row.get(1)?,
                    path: row.get(2)?,
                })
            })?
            .collect::<SqlResult<Vec<_>>>()?;
        Ok(rows)
    }
}
