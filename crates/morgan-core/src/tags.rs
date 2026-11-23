//! Tags: one `tags` CRDT doc holds the whole tree, and each board, doc and post-it keeps its own
//! `tag_ids` list. The `tag_paths` and `taggings` tables are derived from both (see `indexer.rs`).
//!
//! Tags doc: `{ tags: { <id>: { id, name, parent_id?, archived_at?, merged_into? } } }`.
//!
//! Rules the writes enforce:
//! - Names are trimmed, non-empty and have no `/` (paths join names with `/`).
//! - Names are unique among active siblings, compared case-insensitively (Unicode lowercase).
//!   Archived siblings do not count. Concurrent creates can still produce a duplicate; both stay.
//! - Archiving hides a tag and its subtree from the tree and from taggings. The item's `tag_ids`
//!   keep the id, so unarchiving brings the taggings back.
//! - Merging A into B sets `A.merged_into = B` and archives A. A has no active children (move or
//!   archive them first). The indexer resolves A to B, so no item is rewritten.
//! - Filtering by a tag includes its descendants (`catalog` matches `catalog/sku`).

use std::collections::{HashMap, HashSet};

use automerge::{
    AutoCommit, ObjId, ObjType, ROOT, ReadDoc, ScalarValue, Value, ValueRef,
    transaction::Transactable,
};
use rusqlite::{Connection, OptionalExtension, Transaction, TransactionBehavior, params};
use serde::Serialize;

use crate::board::{Board, Content, TrackedDoc, get_str, map_at, new_id, now_ms};
use crate::indexer::{meta, set_meta};
use crate::{Appended, Error, Result, Store, append_changes, board_log, replay_doc};

const TAGS_KIND: &str = "tags";
const TAGS_DOC_KEY: &str = "tags_doc";

/// One tag as the tree shows it. `count` is the items tagged with this tag itself; `total` also
/// counts items tagged with any descendant, each item once.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct TagNode {
    pub id: String,
    pub name: String,
    pub path: String,
    pub count: usize,
    pub total: usize,
    pub children: Vec<TagNode>,
}

/// A tag, by id and full path (`catalog/sku`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct TagRef {
    pub id: String,
    pub path: String,
}

/// A board, doc or post-it that carries a tag.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct TaggedItem {
    pub target_id: String,
    /// `board`, `doc` or `postit`.
    pub target_kind: String,
    pub title: String,
}

/// A tag entry as stored in the tags doc.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct TagRecord {
    pub id: String,
    pub name: String,
    pub parent_id: Option<String>,
    pub archived_at: Option<i64>,
    pub merged_into: Option<String>,
}

impl TagRecord {
    fn is_active(&self) -> bool {
        self.archived_at.is_none() && self.merged_into.is_none()
    }
}

/// The tree as the indexer and the writes read it: active tags with active ancestors, and alias
/// resolution. Built from the tags doc, so it is always the latest state.
pub(crate) struct TagIndex {
    records: HashMap<String, TagRecord>,
    /// Active tags only: id to (parent id, path).
    paths: HashMap<String, (Option<String>, String)>,
}

impl TagIndex {
    pub(crate) fn new(records: Vec<TagRecord>) -> Self {
        let records: HashMap<String, TagRecord> =
            records.into_iter().map(|r| (r.id.clone(), r)).collect();
        let paths = records
            .keys()
            .filter_map(|id| {
                let path = path_of(&records, id)?;
                Some((id.clone(), (records[id].parent_id.clone(), path)))
            })
            .collect();
        Self { records, paths }
    }

    /// The full path of an active tag; `None` when it is archived, merged or under an archived tag.
    pub(crate) fn path(&self, id: &str) -> Option<&str> {
        self.paths.get(id).map(|(_, path)| path.as_str())
    }

    /// The active tag an id stands for: merged ids follow their `merged_into` chain.
    pub(crate) fn resolve(&self, id: &str) -> Option<String> {
        let mut current = id;
        let mut seen = HashSet::new();
        loop {
            if !seen.insert(current) {
                return None;
            }
            let record = self.records.get(current)?;
            match &record.merged_into {
                Some(next) => current = next,
                None => return self.paths.contains_key(current).then(|| current.to_owned()),
            }
        }
    }

    /// Active tags as (id, parent id, path).
    pub(crate) fn active(&self) -> impl Iterator<Item = (&str, Option<&str>, &str)> {
        self.paths
            .iter()
            .map(|(id, (parent, path))| (id.as_str(), parent.as_deref(), path.as_str()))
    }

    /// The active tag at a path, with segments compared case-insensitively.
    fn find_path(&self, path: &str) -> Option<String> {
        let wanted = path.to_lowercase();
        self.paths
            .iter()
            .find(|(_, (_, found))| found.to_lowercase() == wanted)
            .map(|(id, _)| id.clone())
    }
}

/// Joins names from the root down to `id`, or `None` when a tag on the way is missing, not active,
/// or part of a cycle.
fn path_of(records: &HashMap<String, TagRecord>, id: &str) -> Option<String> {
    let mut names = Vec::new();
    let mut seen = HashSet::new();
    let mut current = id;
    loop {
        if !seen.insert(current) {
            return None;
        }
        let record = records.get(current)?;
        if !record.is_active() {
            return None;
        }
        names.push(record.name.as_str());
        match record.parent_id.as_deref() {
            Some(parent) => current = parent,
            None => break,
        }
    }
    names.reverse();
    Some(names.join("/"))
}

/// The tag index as stored now. Empty when no tag exists yet.
pub(crate) fn load_index(conn: &Connection) -> Result<TagIndex> {
    let records = match tags_doc_id(conn)? {
        Some(id) => read_records(&replay_doc(conn, &id)?),
        None => Vec::new(),
    };
    Ok(TagIndex::new(records))
}

fn tags_doc_id(conn: &Connection) -> Result<Option<String>> {
    meta(conn, TAGS_DOC_KEY)
}

/// Replaces the derived `tag_paths` rows with the active tree.
pub(crate) fn write_tag_paths(tx: &Transaction<'_>, index: &TagIndex) -> Result<()> {
    tx.execute("DELETE FROM tag_paths", [])?;
    for (id, parent, path) in index.active() {
        tx.execute(
            "INSERT INTO tag_paths (tag_id, parent_id, path) VALUES (?1, ?2, ?3)",
            params![id, parent, path],
        )?;
    }
    Ok(())
}

/// The tag ids an item (board, doc or post-it) lists in `tag_ids`, in list order.
pub(crate) fn read_item_tag_ids(doc: &AutoCommit) -> Vec<String> {
    let Ok(Some((Value::Object(ObjType::List), list))) = doc.get(ROOT, "tag_ids") else {
        return Vec::new();
    };
    (0..doc.length(&list))
        .filter_map(|index| read_str_at(doc, &list, index))
        .collect()
}

fn read_str_at(doc: &AutoCommit, list: &ObjId, index: usize) -> Option<String> {
    match doc.get(list, index).ok()?? {
        (Value::Scalar(value), _) => match value.as_ref() {
            ScalarValue::Str(text) => Some(text.to_string()),
            _ => None,
        },
        _ => None,
    }
}

fn read_records(doc: &AutoCommit) -> Vec<TagRecord> {
    let Ok(tags) = map_at(doc, &ROOT, "tags") else {
        return Vec::new();
    };
    doc.map_range(&tags, ..)
        .filter_map(|item| {
            let ValueRef::Object(ObjType::Map) = item.value else {
                return None;
            };
            let entry = item.id();
            Some(TagRecord {
                id: item.key.to_string(),
                name: get_str(doc, &entry, "name")?,
                parent_id: get_str(doc, &entry, "parent_id"),
                archived_at: get_int(doc, &entry, "archived_at"),
                merged_into: get_str(doc, &entry, "merged_into"),
            })
        })
        .collect()
}

fn get_int(doc: &AutoCommit, obj: &ObjId, key: &str) -> Option<i64> {
    match doc.get(obj, key).ok()?? {
        (Value::Scalar(value), _) => match value.as_ref() {
            ScalarValue::Int(value) => Some(*value),
            _ => None,
        },
        _ => None,
    }
}

fn tags_map(doc: &AutoCommit) -> Result<ObjId> {
    map_at(doc, &ROOT, "tags")
}

fn tag_entry(doc: &AutoCommit, id: &str) -> Result<ObjId> {
    let tags = tags_map(doc)?;
    match doc.get(&tags, id)? {
        Some((Value::Object(ObjType::Map), entry)) => Ok(entry),
        _ => Err(Error::InvalidTag(format!("tag {id} does not exist"))),
    }
}

fn new_tags_doc() -> Result<AutoCommit> {
    let mut doc = crate::attribution::new_doc();
    doc.put_object(ROOT, "tags", ObjType::Map)?;
    Ok(doc)
}

/// Trims a tag name and rejects names that are empty or contain `/`.
fn clean_name(name: &str) -> Result<String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err(Error::InvalidTag("tag name cannot be empty".to_owned()));
    }
    if trimmed.contains('/') {
        return Err(Error::InvalidTag("tag names cannot contain '/'".to_owned()));
    }
    Ok(trimmed.to_owned())
}

/// Fails when an active sibling under `parent` already has `name`, compared case-insensitively.
fn ensure_unique(
    records: &[TagRecord],
    parent: Option<&str>,
    name: &str,
    except: Option<&str>,
) -> Result<()> {
    let wanted = name.to_lowercase();
    let taken = records.iter().any(|record| {
        record.is_active()
            && record.parent_id.as_deref() == parent
            && Some(record.id.as_str()) != except
            && record.name.to_lowercase() == wanted
    });
    if taken {
        return Err(Error::InvalidTag(format!(
            "a sibling tag named {name} already exists"
        )));
    }
    Ok(())
}

fn set_optional_str(
    doc: &mut AutoCommit,
    obj: &ObjId,
    key: &str,
    value: Option<&str>,
) -> Result<()> {
    match value {
        Some(value) => doc.put(obj, key, value)?,
        None => {
            if doc.get(obj, key)?.is_some() {
                doc.delete(obj, key)?;
            }
        }
    }
    Ok(())
}

fn put_tag(doc: &mut AutoCommit, id: &str, name: &str, parent: Option<&str>) -> Result<()> {
    let tags = tags_map(doc)?;
    let entry = doc.put_object(&tags, id, ObjType::Map)?;
    doc.put(&entry, "id", id)?;
    doc.put(&entry, "name", name)?;
    set_optional_str(doc, &entry, "parent_id", parent)?;
    Ok(())
}

/// The tag list of an item, created on first use.
fn item_tag_list(doc: &mut AutoCommit) -> Result<ObjId> {
    match doc.get(ROOT, "tag_ids")? {
        Some((Value::Object(ObjType::List), list)) => Ok(list),
        _ => Ok(doc.put_object(ROOT, "tag_ids", ObjType::List)?),
    }
}

/// Writes an item's `tag_ids` list in the given order. Used when an item is copied.
pub(crate) fn write_item_tag_ids(doc: &mut AutoCommit, tag_ids: &[String]) -> Result<()> {
    let list = item_tag_list(doc)?;
    for tag_id in tag_ids {
        let len = doc.length(&list);
        doc.insert(&list, len, tag_id.as_str())?;
    }
    Ok(())
}

fn item_tag_positions(doc: &AutoCommit, list: &ObjId, tag_id: &str) -> Vec<usize> {
    (0..doc.length(list))
        .filter(|&index| read_str_at(doc, list, index).as_deref() == Some(tag_id))
        .collect()
}

/// Builds the nested tree from the flat rows of `tag_paths`, with counts.
struct Row {
    id: String,
    parent: Option<String>,
    name: String,
    path: String,
    count: usize,
    total: usize,
}

fn build_children(
    parent: Option<&str>,
    rows: &[Row],
    by_parent: &HashMap<Option<&str>, Vec<usize>>,
) -> Vec<TagNode> {
    let Some(indexes) = by_parent.get(&parent) else {
        return Vec::new();
    };
    let mut nodes: Vec<&Row> = indexes.iter().map(|&index| &rows[index]).collect();
    nodes.sort_by(|a, b| {
        a.name
            .to_lowercase()
            .cmp(&b.name.to_lowercase())
            .then_with(|| a.id.cmp(&b.id))
    });
    nodes
        .into_iter()
        .map(|row| TagNode {
            id: row.id.clone(),
            name: row.name.clone(),
            path: row.path.clone(),
            count: row.count,
            total: row.total,
            children: build_children(Some(row.id.as_str()), rows, by_parent),
        })
        .collect()
}

impl Store {
    /// The active tree with direct and rolled-up item counts.
    pub fn tag_tree(&mut self) -> Result<Vec<TagNode>> {
        self.catch_up_index()?;
        let conn = &self.conn;
        let tag_rows: Vec<(String, Option<String>, String)> = {
            let mut statement = conn.prepare("SELECT tag_id, parent_id, path FROM tag_paths")?;
            statement
                .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))?
                .collect::<std::result::Result<_, _>>()?
        };
        let taggings: Vec<(String, String)> = {
            let mut statement = conn.prepare("SELECT target_id, tag_id FROM taggings")?;
            statement
                .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
                .collect::<std::result::Result<_, _>>()?
        };
        let parent_of: HashMap<&str, Option<&str>> = tag_rows
            .iter()
            .map(|(id, parent, _)| (id.as_str(), parent.as_deref()))
            .collect();
        // Items per tag as sets, so an item counts once: `own` for the tag itself, `subtree` for
        // the tag and its descendants.
        let mut own: HashMap<&str, HashSet<&str>> = HashMap::new();
        let mut subtree: HashMap<&str, HashSet<&str>> = HashMap::new();
        for (target, tag) in &taggings {
            own.entry(tag.as_str()).or_default().insert(target.as_str());
            let mut current = Some(tag.as_str());
            let mut seen = HashSet::new();
            while let Some(id) = current {
                if !seen.insert(id) {
                    break;
                }
                subtree.entry(id).or_default().insert(target.as_str());
                current = parent_of.get(id).copied().flatten();
            }
        }
        let rows: Vec<Row> = tag_rows
            .iter()
            .map(|(id, parent, path)| Row {
                id: id.clone(),
                parent: parent.clone(),
                name: path.rsplit('/').next().unwrap_or(path).to_owned(),
                path: path.clone(),
                count: own.get(id.as_str()).map_or(0, HashSet::len),
                total: subtree.get(id.as_str()).map_or(0, HashSet::len),
            })
            .collect();
        let mut by_parent: HashMap<Option<&str>, Vec<usize>> = HashMap::new();
        for (index, row) in rows.iter().enumerate() {
            by_parent
                .entry(row.parent.as_deref())
                .or_default()
                .push(index);
        }
        Ok(build_children(None, &rows, &by_parent))
    }

    /// Items tagged with `tag_id` or any of its descendants. A merged tag resolves to its target.
    pub fn tag_items(&mut self, tag_id: &str) -> Result<Vec<TaggedItem>> {
        self.catch_up_index()?;
        let index = load_index(&self.conn)?;
        let id = index
            .resolve(tag_id)
            .ok_or_else(|| Error::InvalidTag(format!("tag {tag_id} is missing or archived")))?;
        let targets: Vec<(String, String)> = {
            let mut statement = self.conn.prepare(
                "WITH RECURSIVE subtree (id) AS (
                   SELECT ?1
                   UNION
                   SELECT p.tag_id FROM tag_paths p JOIN subtree s ON p.parent_id = s.id
                 )
                 SELECT DISTINCT t.target_id, t.target_kind FROM taggings t
                 WHERE t.tag_id IN (SELECT id FROM subtree)
                 ORDER BY t.target_kind, t.target_id",
            )?;
            statement
                .query_map([id], |row| Ok((row.get(0)?, row.get(1)?)))?
                .collect::<std::result::Result<_, _>>()?
        };
        targets
            .into_iter()
            .map(|(target_id, target_kind)| {
                let title = self.item_title(&target_id, &target_kind)?;
                Ok(TaggedItem {
                    target_id,
                    target_kind,
                    title,
                })
            })
            .collect()
    }

    /// The active tags on one item, through merges, sorted by path.
    pub fn tags_of(&mut self, target_id: &str) -> Result<Vec<TagRef>> {
        self.catch_up_index()?;
        let mut statement = self.conn.prepare(
            "SELECT p.tag_id, p.path FROM taggings t
             JOIN tag_paths p ON p.tag_id = t.tag_id
             WHERE t.target_id = ?1 ORDER BY p.path",
        )?;
        let tags: Vec<TagRef> = statement
            .query_map([target_id], |row| {
                Ok(TagRef {
                    id: row.get(0)?,
                    path: row.get(1)?,
                })
            })?
            .collect::<std::result::Result<_, _>>()?;
        Ok(tags)
    }

    /// The path of an active tag, read from the tags doc; `None` when archived, merged or missing.
    pub fn tag_path(&self, tag_id: &str) -> Result<Option<String>> {
        Ok(load_index(&self.conn)?.path(tag_id).map(str::to_owned))
    }

    /// Applies the tag at `path` to an item and returns its id. With `create`, missing tags are
    /// created. The target is checked first, so a bad target creates no tags.
    pub fn apply_tag_at_path(
        &mut self,
        target_id: &str,
        path: &str,
        create: bool,
    ) -> Result<String> {
        let kind: Option<String> = self
            .conn
            .query_row("SELECT kind FROM docs WHERE id = ?1", [target_id], |row| {
                row.get(0)
            })
            .optional()?;
        let is_item = kind.as_deref().is_some_and(crate::components::is_item_kind)
            || board_log::write::has_ops(&self.conn, target_id)?;
        if !is_item {
            return Err(Error::InvalidTag(format!(
                "{target_id} is not a board, doc or post-it"
            )));
        }
        let tag_id = self.tag_id_for_path(path, create)?;
        self.apply_tag(target_id, &tag_id)?;
        Ok(tag_id)
    }

    /// The id of the active tag at `path` (`catalog/sku`). With `create`, missing segments are
    /// created in one write. Segments match case-insensitively.
    pub fn tag_id_for_path(&mut self, path: &str, create: bool) -> Result<String> {
        let segments = path_segments(path)?;
        if !create {
            let index = load_index(&self.conn)?;
            return index
                .find_path(&segments.join("/"))
                .ok_or_else(|| Error::InvalidTag(format!("no tag at {path}")));
        }
        self.write_tags(|doc| {
            let mut records = read_records(doc);
            let mut parent: Option<String> = None;
            for segment in &segments {
                let wanted = segment.to_lowercase();
                let found = records.iter().find(|record| {
                    record.is_active()
                        && record.parent_id == parent
                        && record.name.to_lowercase() == wanted
                });
                let id = match found {
                    Some(record) => record.id.clone(),
                    None => {
                        let id = new_id();
                        put_tag(doc, &id, segment, parent.as_deref())?;
                        records.push(TagRecord {
                            id: id.clone(),
                            name: segment.clone(),
                            parent_id: parent.clone(),
                            archived_at: None,
                            merged_into: None,
                        });
                        id
                    }
                };
                parent = Some(id);
            }
            Ok(parent.unwrap_or_default())
        })
    }

    /// Creates a tag under `parent` (or at the root) and returns its id.
    pub fn create_tag(&mut self, parent_id: Option<&str>, name: &str) -> Result<String> {
        let name = clean_name(name)?;
        self.write_tags(|doc| {
            let records = read_records(doc);
            if let Some(parent) = parent_id {
                require_active(&TagIndex::new(records.clone()), parent)?;
            }
            ensure_unique(&records, parent_id, &name, None)?;
            let id = new_id();
            put_tag(doc, &id, &name, parent_id)?;
            Ok(id)
        })
    }

    pub fn rename_tag(&mut self, tag_id: &str, name: &str) -> Result<()> {
        let name = clean_name(name)?;
        self.write_tags(|doc| {
            let records = read_records(doc);
            let record = require_record_active(&records, tag_id)?;
            ensure_unique(&records, record.parent_id.as_deref(), &name, Some(tag_id))?;
            let entry = tag_entry(doc, tag_id)?;
            doc.put(&entry, "name", name.as_str())?;
            Ok(())
        })
    }

    /// Re-parents a tag; `None` moves it to the root. Rejects a move under itself or its descendants.
    #[expect(
        clippy::excessive_nesting,
        reason = "legacy: over the complexity limit; shrink it, never grow it"
    )]
    pub fn move_tag(&mut self, tag_id: &str, parent_id: Option<&str>) -> Result<()> {
        self.write_tags(|doc| {
            let records = read_records(doc);
            let record = require_record_active(&records, tag_id)?;
            if let Some(parent) = parent_id {
                if parent == tag_id {
                    return Err(Error::InvalidTag(
                        "a tag cannot move under itself".to_owned(),
                    ));
                }
                require_active(&TagIndex::new(records.clone()), parent)?;
                let by_id: HashMap<&str, &TagRecord> =
                    records.iter().map(|r| (r.id.as_str(), r)).collect();
                let mut current = Some(parent);
                let mut seen = HashSet::new();
                while let Some(id) = current {
                    if id == tag_id {
                        return Err(Error::InvalidTag(
                            "a tag cannot move under its own descendant".to_owned(),
                        ));
                    }
                    if !seen.insert(id) {
                        break;
                    }
                    current = by_id.get(id).and_then(|r| r.parent_id.as_deref());
                }
            }
            ensure_unique(&records, parent_id, &record.name, Some(tag_id))?;
            let entry = tag_entry(doc, tag_id)?;
            set_optional_str(doc, &entry, "parent_id", parent_id)?;
            Ok(())
        })
    }

    /// Archives a tag and its subtree. Archiving an archived tag does nothing.
    pub fn archive_tag(&mut self, tag_id: &str) -> Result<()> {
        self.write_tags(|doc| {
            let records = read_records(doc);
            let record = records
                .iter()
                .find(|r| r.id == tag_id)
                .ok_or_else(|| Error::InvalidTag(format!("tag {tag_id} does not exist")))?;
            if record.archived_at.is_some() {
                return Ok(());
            }
            let entry = tag_entry(doc, tag_id)?;
            doc.put(&entry, "archived_at", now_ms())?;
            Ok(())
        })
    }

    /// Merges tag `from` into `into`: `from` becomes an alias of `into` and is archived.
    pub fn merge_tag(&mut self, from: &str, into: &str) -> Result<()> {
        if from == into {
            return Err(Error::InvalidTag(
                "cannot merge a tag into itself".to_owned(),
            ));
        }
        self.write_tags(|doc| {
            let records = read_records(doc);
            require_record_active(&records, from)?;
            require_active(&TagIndex::new(records.clone()), into)?;
            if records
                .iter()
                .any(|r| r.is_active() && r.parent_id.as_deref() == Some(from))
            {
                return Err(Error::InvalidTag(format!(
                    "move or archive the children of {from} before merging it"
                )));
            }
            let entry = tag_entry(doc, from)?;
            doc.put(&entry, "merged_into", into)?;
            doc.put(&entry, "archived_at", now_ms())?;
            Ok(())
        })
    }

    /// Adds an active tag to an item's `tag_ids`. Applying it twice stores it once.
    pub fn apply_tag(&mut self, target_id: &str, tag_id: &str) -> Result<()> {
        if board_log::write::has_ops(&self.conn, target_id)? {
            return self.edit_op_board_tags(target_id, |ids, index| {
                require_active(index, tag_id)?;
                if !ids.iter().any(|id| id == tag_id) {
                    ids.push(tag_id.to_owned());
                }
                Ok(())
            });
        }
        self.edit_item(target_id, |doc, index| {
            require_active(index, tag_id)?;
            let list = item_tag_list(doc)?;
            if item_tag_positions(doc, &list, tag_id).is_empty() {
                let len = doc.length(&list);
                doc.insert(&list, len, tag_id)?;
            }
            Ok(())
        })
    }

    /// Removes every occurrence of a tag from an item's `tag_ids`, archived tags included.
    pub fn remove_tag(&mut self, target_id: &str, tag_id: &str) -> Result<()> {
        if board_log::write::has_ops(&self.conn, target_id)? {
            return self.edit_op_board_tags(target_id, |ids, _| {
                ids.retain(|id| id != tag_id);
                Ok(())
            });
        }
        self.edit_item(target_id, |doc, _| {
            let Some((Value::Object(ObjType::List), list)) = doc.get(ROOT, "tag_ids")? else {
                return Ok(());
            };
            for index in item_tag_positions(doc, &list, tag_id).into_iter().rev() {
                doc.delete(&list, index)?;
            }
            Ok(())
        })
    }

    fn item_title(&self, id: &str, kind: &str) -> Result<String> {
        if let Some(record) = board_log::tags::board_record(&self.conn, id)? {
            return Ok(board_log::tags::title(&record));
        }
        let doc = replay_doc(&self.conn, id)?;
        let tracked = TrackedDoc::loaded(id.to_owned(), doc);
        Ok(match kind {
            "board" => Board { tracked }.title(),
            _ => Content { tracked }.title(),
        })
    }

    /// Runs one write against the tags doc in an IMMEDIATE transaction, creating the doc on first use.
    fn write_tags<T>(&mut self, edit: impl FnOnce(&mut AutoCommit) -> Result<T>) -> Result<T> {
        let tx = self
            .conn
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let (mut tracked, is_new) = match tags_doc_id(&tx)? {
            Some(id) => (TrackedDoc::loaded(id.clone(), replay_doc(&tx, &id)?), false),
            None => (TrackedDoc::created(new_id(), new_tags_doc()?), true),
        };
        let value = edit(tracked.doc_mut())?;
        append_changes(&tx, &mut tracked, TAGS_KIND, &mut Appended::default())?;
        if is_new {
            set_meta(&tx, TAGS_DOC_KEY, tracked.id())?;
        }
        tx.commit()?;
        Ok(value)
    }

    /// Runs one change on an item's CRDT (board, doc or post-it), after checking its kind.
    fn edit_item(
        &mut self,
        target_id: &str,
        edit: impl FnOnce(&mut AutoCommit, &TagIndex) -> Result<()>,
    ) -> Result<()> {
        let tx = self
            .conn
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let kind: Option<String> = tx
            .query_row("SELECT kind FROM docs WHERE id = ?1", [target_id], |row| {
                row.get(0)
            })
            .optional()?;
        let kind = match kind.as_deref() {
            Some(kind) if crate::components::is_item_kind(kind) => kind.to_owned(),
            _ => {
                return Err(Error::InvalidTag(format!(
                    "{target_id} is not a board, doc or post-it"
                )));
            }
        };
        let index = load_index(&tx)?;
        let mut tracked = TrackedDoc::loaded(target_id.to_owned(), replay_doc(&tx, target_id)?);
        edit(tracked.doc_mut(), &index)?;
        append_changes(&tx, &mut tracked, &kind, &mut Appended::default())?;
        tx.commit()?;
        Ok(())
    }
}

fn path_segments(path: &str) -> Result<Vec<String>> {
    let segments: Vec<String> = path.split('/').map(clean_name).collect::<Result<_>>()?;
    Ok(segments)
}

fn require_active(index: &TagIndex, id: &str) -> Result<()> {
    index
        .path(id)
        .map(|_| ())
        .ok_or_else(|| Error::InvalidTag(format!("tag {id} is missing or archived")))
}

fn require_record_active<'a>(records: &'a [TagRecord], id: &str) -> Result<&'a TagRecord> {
    records
        .iter()
        .find(|record| record.id == id && record.is_active())
        .ok_or_else(|| Error::InvalidTag(format!("tag {id} is missing or archived")))
}
