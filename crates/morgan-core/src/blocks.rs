//! The block body of a doc: `blocks: Map<block id, Map>`.
//!
//! ```text
//! blocks[id] = { order, type, attrs?: Map, text: Text, archived_at? }
//! table      = { order, type: "table", rows: Map<row id, { order, archived_at?, cells: Map<col, Text> }> }
//! ```
//!
//! Blocks are ordered by the fractional `order` string, never by position, so a move writes only
//! `order` and a concurrent edit inside the moved block is kept (editor-binding spike, 2026-11-20).
//! `order` and `type` are plain scalar strings here; the JS peer must write them as
//! `ImmutableString`, or Automerge makes them Text and concurrent moves interleave characters.
//! Archiving sets `archived_at`; nothing is deleted. Reads skip malformed blocks and block types
//! from a newer schema instead of failing.

use std::collections::BTreeMap;

use automerge::{
    ObjId, ObjType, ROOT, ReadDoc, ScalarValue, ScalarValueRef, Value, transaction::Transactable,
};

use crate::board::{Content, NodeKind, get_str, is_archived, map_at, new_id, now_ms};
use crate::fractional::{is_order_key, key_between};
use crate::{Error, Result};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BlockType {
    Paragraph,
    Heading,
    ListItem,
    Code,
    Quote,
    Table,
}

impl BlockType {
    pub fn as_str(self) -> &'static str {
        match self {
            BlockType::Paragraph => "paragraph",
            BlockType::Heading => "heading",
            BlockType::ListItem => "list_item",
            BlockType::Code => "code",
            BlockType::Quote => "quote",
            BlockType::Table => "table",
        }
    }

    fn parse(value: &str) -> Option<Self> {
        Some(match value {
            "paragraph" => BlockType::Paragraph,
            "heading" => BlockType::Heading,
            "list_item" => BlockType::ListItem,
            "code" => BlockType::Code,
            "quote" => BlockType::Quote,
            "table" => BlockType::Table,
            _ => return None,
        })
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum Attr {
    Str(String),
    Int(i64),
    Bool(bool),
}

#[derive(Debug, Clone, PartialEq)]
pub struct TableRow {
    pub id: String,
    pub order: String,
    /// `(column key, text)`, sorted by column key.
    pub cells: Vec<(String, String)>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Block {
    pub id: String,
    pub order: String,
    pub block_type: BlockType,
    pub attrs: BTreeMap<String, Attr>,
    /// Empty for tables.
    pub text: String,
    /// Active rows in row order; empty unless this is a table.
    pub rows: Vec<TableRow>,
}

impl Content {
    fn require_doc(&self) -> Result<()> {
        if self.kind() == Some(NodeKind::Doc) {
            Ok(())
        } else {
            Err(Error::InvalidBoardEdit("only a doc has blocks".to_owned()))
        }
    }

    /// The `blocks` map, created if this doc predates blocks.
    fn blocks_obj(&mut self) -> Result<ObjId> {
        self.require_doc()?;
        let doc = self.tracked.doc_mut();
        match map_at(doc, &ROOT, "blocks") {
            Ok(obj) => Ok(obj),
            Err(_) => Ok(doc.put_object(ROOT, "blocks", ObjType::Map)?),
        }
    }

    fn active_block(&mut self, id: &str) -> Result<ObjId> {
        let blocks = self.blocks_obj()?;
        let doc = self.tracked.doc();
        map_at(doc, &blocks, id)
            .ok()
            .filter(|obj| !is_archived(doc, obj) && read_order(doc, obj).is_some())
            .ok_or_else(|| Error::InvalidBoardEdit(format!("block {id} is missing or archived")))
    }

    /// Active blocks in document order. Blocks that are malformed or of an unknown type are skipped.
    pub fn blocks(&self) -> Vec<Block> {
        let doc = self.tracked.doc();
        let Ok(blocks) = map_at(doc, &ROOT, "blocks") else {
            return Vec::new();
        };
        let mut out: Vec<Block> = doc
            .map_range(&blocks, ..)
            .filter_map(|item| {
                let automerge::ValueRef::Object(ObjType::Map) = item.value else {
                    return None;
                };
                let obj = item.id();
                if is_archived(doc, &obj) {
                    return None;
                }
                read_block(self, item.key.to_string(), &obj)
            })
            .collect();
        out.sort_by(|a, b| a.order.cmp(&b.order).then_with(|| a.id.cmp(&b.id)));
        out
    }

    /// Inserts a block after `after` (`None` puts it first) and returns its id.
    pub fn insert_block(
        &mut self,
        after: Option<&str>,
        block_type: BlockType,
        text: &str,
    ) -> Result<String> {
        let blocks = self.blocks_obj()?;
        let order = self.order_after(after, None)?;
        let id = new_id();
        let doc = self.tracked.doc_mut();
        let block = doc.put_object(&blocks, id.as_str(), ObjType::Map)?;
        doc.put(&block, "order", order.as_str())?;
        doc.put(&block, "type", block_type.as_str())?;
        if block_type == BlockType::Table {
            doc.put_object(&block, "rows", ObjType::Map)?;
        } else {
            let text_obj = doc.put_object(&block, "text", ObjType::Text)?;
            doc.splice_text(&text_obj, 0, 0, text)?;
        }
        Ok(id)
    }

    /// Replaces the characters `start..end` (Unicode scalar offsets) of a block's text.
    pub fn replace_text(
        &mut self,
        block_id: &str,
        start: usize,
        end: usize,
        insert: &str,
    ) -> Result<()> {
        let block = self.active_block(block_id)?;
        let doc = self.tracked.doc_mut();
        let text_obj = match doc.get(&block, "text")? {
            Some((Value::Object(ObjType::Text), obj)) => obj,
            _ => {
                return Err(Error::InvalidBoardEdit(format!(
                    "block {block_id} has no text"
                )));
            }
        };
        let current = doc.text(&text_obj)?;
        let char_count = current.chars().count();
        if start > end || end > char_count {
            return Err(Error::InvalidBoardEdit(format!(
                "text range {start}..{end} is outside 0..{char_count}"
            )));
        }
        // Automerge's default text encoding (no utf8/utf16-indexing feature) counts code points.
        doc.splice_text(&text_obj, start, (end - start) as isize, insert)?;
        Ok(())
    }

    pub fn set_attr(&mut self, block_id: &str, key: &str, value: Attr) -> Result<()> {
        let block = self.active_block(block_id)?;
        let doc = self.tracked.doc_mut();
        let attrs = match doc.get(&block, "attrs")? {
            Some((Value::Object(ObjType::Map), obj)) => obj,
            _ => doc.put_object(&block, "attrs", ObjType::Map)?,
        };
        match value {
            Attr::Str(text) => doc.put(&attrs, key, text.as_str())?,
            Attr::Int(number) => doc.put(&attrs, key, number)?,
            Attr::Bool(flag) => doc.put(&attrs, key, flag)?,
        }
        Ok(())
    }

    /// Moves a block after `after` (`None` puts it first). Writes only `order`.
    pub fn move_block(&mut self, block_id: &str, after: Option<&str>) -> Result<()> {
        let block = self.active_block(block_id)?;
        if after == Some(block_id) {
            return Err(Error::InvalidBoardEdit(
                "a block cannot move after itself".to_owned(),
            ));
        }
        let order = self.order_after(after, Some(block_id))?;
        self.tracked
            .doc_mut()
            .put(&block, "order", order.as_str())?;
        Ok(())
    }

    pub fn archive_block(&mut self, block_id: &str) -> Result<()> {
        let block = self.active_block(block_id)?;
        self.tracked
            .doc_mut()
            .put(&block, "archived_at", now_ms())?;
        Ok(())
    }

    /// Doc `archived_at` in ms since the epoch; `None` while active.
    pub fn archived_at(&self) -> Option<i64> {
        match self.tracked.doc().get(ROOT, "archived_at").ok()?? {
            (Value::Scalar(value), _) => match value.as_ref() {
                ScalarValue::Int(ms) => Some(*ms),
                _ => None,
            },
            _ => None,
        }
    }

    pub fn tag_ids(&self) -> Vec<String> {
        let doc = self.tracked.doc();
        let Ok(Some((Value::Object(ObjType::List), list))) = doc.get(ROOT, "tag_ids") else {
            return Vec::new();
        };
        (0..doc.length(&list))
            .filter_map(|index| get_str_at(doc, &list, index))
            .collect()
    }

    /// `(id, order)` of the active, readable blocks in document order. Cheaper than `blocks()`:
    /// no text, attrs or rows are read, so inserting into a long doc stays fast.
    fn active_orders(&self) -> Vec<(String, String)> {
        let doc = self.tracked.doc();
        let Ok(blocks) = map_at(doc, &ROOT, "blocks") else {
            return Vec::new();
        };
        let mut out: Vec<(String, String)> = doc
            .map_range(&blocks, ..)
            .filter_map(|item| {
                let automerge::ValueRef::Object(ObjType::Map) = item.value else {
                    return None;
                };
                let obj = item.id();
                if is_archived(doc, &obj) {
                    return None;
                }
                BlockType::parse(&get_str(doc, &obj, "type")?)?;
                Some((item.key.to_string(), read_order(doc, &obj)?))
            })
            .collect();
        out.sort_by(|a, b| a.1.cmp(&b.1).then_with(|| a.0.cmp(&b.0)));
        out
    }

    /// A key that sorts right after `after` among active blocks, ignoring `skip`.
    fn order_after(&self, after: Option<&str>, skip: Option<&str>) -> Result<String> {
        let blocks: Vec<(String, String)> = self
            .active_orders()
            .into_iter()
            .filter(|(id, _)| Some(id.as_str()) != skip)
            .collect();
        let (lower, upper) = match after {
            None => (None, blocks.first().map(|(_, order)| order.as_str())),
            Some(id) => {
                let index = blocks
                    .iter()
                    .position(|(block_id, _)| block_id == id)
                    .ok_or_else(|| {
                        Error::InvalidBoardEdit(format!("block {id} is missing or archived"))
                    })?;
                (
                    Some(blocks[index].1.as_str()),
                    blocks.get(index + 1).map(|(_, order)| order.as_str()),
                )
            }
        };
        key_between(lower, upper)
            .ok_or_else(|| Error::MalformedDoc("block order keys cannot be split".to_owned()))
    }
}

fn read_order(doc: &automerge::AutoCommit, obj: &ObjId) -> Option<String> {
    get_str(doc, obj, "order").filter(|order| is_order_key(order))
}

fn read_block(content: &Content, id: String, obj: &ObjId) -> Option<Block> {
    let doc = content.tracked.doc();
    let order = read_order(doc, obj)?;
    let block_type = BlockType::parse(&get_str(doc, obj, "type")?)?;
    let text = match doc.get(obj, "text").ok()? {
        Some((Value::Object(ObjType::Text), text)) => doc.text(&text).ok()?,
        _ => String::new(),
    };
    let rows = if block_type == BlockType::Table {
        read_rows(doc, obj)
    } else {
        Vec::new()
    };
    Some(Block {
        id,
        order,
        block_type,
        attrs: read_attrs(doc, obj),
        text,
        rows,
    })
}

fn read_attrs(doc: &automerge::AutoCommit, block: &ObjId) -> BTreeMap<String, Attr> {
    let Ok(Some((Value::Object(ObjType::Map), attrs))) = doc.get(block, "attrs") else {
        return BTreeMap::new();
    };
    doc.map_range(&attrs, ..)
        .filter_map(|item| {
            let automerge::ValueRef::Scalar(value) = item.value else {
                return None;
            };
            let attr = match value {
                ScalarValueRef::Str(text) => Attr::Str(text.to_string()),
                ScalarValueRef::Int(number) => Attr::Int(number),
                ScalarValueRef::Uint(number) => Attr::Int(i64::try_from(number).ok()?),
                ScalarValueRef::Boolean(flag) => Attr::Bool(flag),
                _ => return None,
            };
            Some((item.key.to_string(), attr))
        })
        .collect()
}

fn read_rows(doc: &automerge::AutoCommit, block: &ObjId) -> Vec<TableRow> {
    let Ok(Some((Value::Object(ObjType::Map), rows))) = doc.get(block, "rows") else {
        return Vec::new();
    };
    let mut out: Vec<TableRow> = doc
        .map_range(&rows, ..)
        .filter_map(|item| {
            let automerge::ValueRef::Object(ObjType::Map) = item.value else {
                return None;
            };
            let row = item.id();
            if is_archived(doc, &row) {
                return None;
            }
            let order = read_order(doc, &row)?;
            let cells = match doc.get(&row, "cells").ok()? {
                Some((Value::Object(ObjType::Map), cells)) => doc
                    .map_range(&cells, ..)
                    .filter_map(|cell| {
                        let automerge::ValueRef::Object(ObjType::Text) = cell.value else {
                            return None;
                        };
                        Some((cell.key.to_string(), doc.text(cell.id()).ok()?))
                    })
                    .collect(),
                _ => Vec::new(),
            };
            Some(TableRow {
                id: item.key.to_string(),
                order,
                cells,
            })
        })
        .collect();
    out.sort_by(|a, b| a.order.cmp(&b.order).then_with(|| a.id.cmp(&b.id)));
    out
}

fn get_str_at(doc: &automerge::AutoCommit, list: &ObjId, index: usize) -> Option<String> {
    match doc.get(list, index).ok()?? {
        (Value::Scalar(value), _) => match value.as_ref() {
            ScalarValue::Str(text) => Some(text.to_string()),
            _ => None,
        },
        _ => None,
    }
}
