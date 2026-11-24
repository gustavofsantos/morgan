//! Knowledge queries: docs and post-its filtered by text, tags, kind, placement and archive state,
//! each with its tags and placements. The Knowledge screen and `morgan mcp`'s `knowledge.search`
//! both call `Store::knowledge`, so a person and an agent see the same results.

use std::collections::HashMap;

use rusqlite::types::Value;
use serde::Serialize;

use crate::board::NodeKind;
use crate::item_tags::ItemTag;
use crate::library::{Placement, fts_query};
use crate::tags::{TagRef, load_index};
use crate::{Error, Result, Store};

/// Where an item sits, for filtering.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub enum PlacementFilter {
    /// Anywhere or nowhere.
    #[default]
    Any,
    /// Has an active node on this board.
    OnBoard(String),
    /// Has no active node on any board (archived boards count as boards).
    Unplaced,
}

/// What to look for. The default matches every active doc and post-it.
#[derive(Debug, Clone, Default)]
pub struct KnowledgeQuery {
    /// Words to find in the title or body, each as a prefix. Empty or blank means no text filter.
    pub text: Option<String>,
    /// Every tag must match, each with its descendants. A merged tag resolves to its target.
    pub tag_ids: Vec<String>,
    pub kind: Option<NodeKind>,
    pub placement: PlacementFilter,
    /// `false` (the default) leaves archived items out; `true` lists only archived items.
    pub archived: bool,
    /// At most this many items; `None` means no limit.
    pub limit: Option<usize>,
}

/// A doc or post-it with what the Knowledge screen shows about it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct KnowledgeItem {
    pub content_id: String,
    /// `doc`, `postit` or `todo`.
    pub kind: String,
    pub title: String,
    /// ms since the Unix epoch.
    pub updated_at: i64,
    /// ms since the Unix epoch; `None` while active.
    pub archived_at: Option<i64>,
    /// Active tags, sorted by path.
    pub tags: Vec<TagRef>,
    /// Active nodes pointing at this item, by board then node.
    pub placements: Vec<Placement>,
}

impl Store {
    /// Docs and post-its matching `query`. With text, best match first; otherwise most recently
    /// changed first.
    #[expect(
        clippy::too_many_lines,
        reason = "legacy: over the complexity limit; shrink it, never grow it"
    )]
    pub fn knowledge(&mut self, query: &KnowledgeQuery) -> Result<Vec<KnowledgeItem>> {
        self.catch_up_index()?;
        let _span = tracing::debug_span!("knowledge.query").entered();
        let index = load_index(&self.conn)?;
        let tag_ids = query
            .tag_ids
            .iter()
            .map(|id| {
                index
                    .resolve(id)
                    .ok_or_else(|| Error::InvalidTag(format!("tag {id} is missing or archived")))
            })
            .collect::<Result<Vec<_>>>()?;

        let mut params: Vec<Value> = Vec::new();
        let mut bind = |value: Value| {
            params.push(value);
            format!("?{}", params.len())
        };
        let mut ctes = Vec::new();
        let mut filters = Vec::new();
        for (i, tag_id) in tag_ids.into_iter().enumerate() {
            let tag = bind(Value::Text(tag_id));
            ctes.push(format!(
                "sub{i} (id) AS (
                   SELECT {tag}
                   UNION
                   SELECT p.tag_id FROM tag_paths p JOIN sub{i} s ON p.parent_id = s.id
                 )"
            ));
            filters.push(format!(
                "EXISTS (SELECT 1 FROM taggings t
                         WHERE t.target_id = l.content_id AND t.tag_id IN sub{i})"
            ));
        }
        let text = query.text.as_deref().and_then(fts_query);
        let from = match &text {
            Some(text) => {
                let text = bind(Value::Text(text.clone()));
                filters.push(format!("search MATCH {text}"));
                "search s JOIN library l ON l.rowid = s.rowid"
            }
            None => "library l",
        };
        if let Some(kind) = query.kind {
            filters.push(format!(
                "l.kind = {}",
                bind(Value::Text(kind.as_str().into()))
            ));
        }
        filters.push(
            if query.archived {
                "l.archived_at IS NOT NULL"
            } else {
                "l.archived_at IS NULL"
            }
            .to_owned(),
        );
        match &query.placement {
            PlacementFilter::Any => {}
            PlacementFilter::OnBoard(board_id) => filters.push(format!(
                "EXISTS (SELECT 1 FROM placements p
                         WHERE p.content_id = l.content_id AND p.board_id = {})",
                bind(Value::Text(board_id.clone()))
            )),
            PlacementFilter::Unplaced => filters.push(
                "NOT EXISTS (SELECT 1 FROM placements p WHERE p.content_id = l.content_id)"
                    .to_owned(),
            ),
        }
        let order = if text.is_some() {
            "bm25(search, 4.0, 1.0), l.updated_at DESC, l.content_id"
        } else {
            "l.updated_at DESC, l.content_id"
        };
        let limit = bind(Value::Integer(
            query
                .limit
                .map_or(-1, |limit| limit.min(i64::MAX as usize) as i64),
        ));
        let with = if ctes.is_empty() {
            String::new()
        } else {
            format!("WITH RECURSIVE {}", ctes.join(", "))
        };
        let sql = format!(
            "{with}
             SELECT l.content_id, l.kind, l.title, l.updated_at, l.archived_at FROM {from}
             WHERE {}
             ORDER BY {order}
             LIMIT {limit}",
            filters.join(" AND ")
        );
        let mut statement = self.conn.prepare(&sql)?;
        let rows: Vec<(String, String, String, i64, Option<i64>)> = statement
            .query_map(rusqlite::params_from_iter(params), |row| {
                Ok((
                    row.get(0)?,
                    row.get(1)?,
                    row.get(2)?,
                    row.get(3)?,
                    row.get(4)?,
                ))
            })?
            .collect::<std::result::Result<_, _>>()?;
        drop(statement);

        let mut tags = self.tags_by_item()?;
        let mut placements = self.placements_by_content()?;
        Ok(rows
            .into_iter()
            .map(
                |(content_id, kind, title, updated_at, archived_at)| KnowledgeItem {
                    tags: tags.remove(&content_id).unwrap_or_default(),
                    placements: placements.remove(&content_id).unwrap_or_default(),
                    content_id,
                    kind,
                    title,
                    updated_at,
                    archived_at,
                },
            )
            .collect())
    }

    fn tags_by_item(&mut self) -> Result<HashMap<String, Vec<TagRef>>> {
        let mut by_item: HashMap<String, Vec<TagRef>> = HashMap::new();
        for ItemTag {
            target_id,
            id,
            path,
        } in self.item_tags()?
        {
            by_item
                .entry(target_id)
                .or_default()
                .push(TagRef { id, path });
        }
        Ok(by_item)
    }

    fn placements_by_content(&self) -> Result<HashMap<String, Vec<Placement>>> {
        let mut statement = self.conn.prepare_cached(
            "SELECT content_id, board_id, node_id FROM placements ORDER BY board_id, node_id",
        )?;
        let mut by_content: HashMap<String, Vec<Placement>> = HashMap::new();
        let rows = statement.query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                Placement {
                    board_id: row.get(1)?,
                    node_id: row.get(2)?,
                },
            ))
        })?;
        for row in rows {
            let (content_id, placement) = row?;
            by_content.entry(content_id).or_default().push(placement);
        }
        Ok(by_content)
    }
}
