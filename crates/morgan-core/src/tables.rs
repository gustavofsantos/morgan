//! Table rows and columns have stable keys. Row moves update only their order;
//! a cell lives in an Automerge Text attached to its row and column keys.

use std::collections::BTreeSet;

use automerge::{AutoCommit, ObjId, ObjType, ReadDoc, Value, ValueRef, transaction::Transactable};

use crate::blocks::{BlockType, read_order};
use crate::board::{Content, get_str, is_archived, map_at, new_id, now_ms};
use crate::fractional::key_between;
use crate::{Error, Result};

impl Content {
    fn table_block(&self, id: &str) -> Result<ObjId> {
        let block = self.active_block(id)?;
        if get_str(self.tracked.doc(), &block, "type").as_deref() == Some(BlockType::Table.as_str())
        {
            Ok(block)
        } else {
            Err(Error::InvalidBoardEdit(format!(
                "block {id} is not a table"
            )))
        }
    }

    /// Column keys in display order. Legacy keys are retained in lexical order
    /// before columns with explicit order keys.
    pub fn table_columns(&self, table_id: &str) -> Result<Vec<String>> {
        let block = self.table_block(table_id)?;
        let doc = self.tracked.doc();
        let rows = map_at(doc, &block, "rows")?;
        Ok(column_keys(doc, &block, &rows))
    }

    /// Appends an empty column and returns its stable key.
    pub fn add_table_column(&mut self, table_id: &str) -> Result<String> {
        let block = self.table_block(table_id)?;
        let doc = self.tracked.doc_mut();
        let rows = map_at(doc, &block, "rows")?;
        let columns = match map_at(doc, &block, "columns") {
            Ok(columns) => columns,
            Err(_) => doc.put_object(&block, "columns", ObjType::Map)?,
        };
        let order = order_after(&ordered_entries(doc, &columns, None), None, true)?;
        let id = new_id();
        let column = doc.put_object(&columns, id.as_str(), ObjType::Map)?;
        doc.put(&column, "order", order.as_str())?;
        for row in ordered_entries(doc, &rows, None) {
            let cell_map = cells(doc, &row.object)?;
            doc.put_object(&cell_map, id.as_str(), ObjType::Text)?;
        }
        Ok(id)
    }

    /// Inserts an empty row after the given row. None inserts at the start.
    pub fn insert_table_row(&mut self, table_id: &str, after: Option<&str>) -> Result<String> {
        let block = self.table_block(table_id)?;
        let doc = self.tracked.doc_mut();
        let rows = map_at(doc, &block, "rows")?;
        let order = order_after(&ordered_entries(doc, &rows, None), after, false)?;
        let columns = column_keys(doc, &block, &rows);
        let id = new_id();
        let row = doc.put_object(&rows, id.as_str(), ObjType::Map)?;
        doc.put(&row, "order", order.as_str())?;
        let cell_map = doc.put_object(&row, "cells", ObjType::Map)?;
        for column in columns {
            doc.put_object(&cell_map, column, ObjType::Text)?;
        }
        Ok(id)
    }

    /// Moves a row by changing only its order key. None moves it to the start.
    pub fn move_table_row(
        &mut self,
        table_id: &str,
        row_id: &str,
        after: Option<&str>,
    ) -> Result<()> {
        let block = self.table_block(table_id)?;
        let doc = self.tracked.doc_mut();
        let rows = map_at(doc, &block, "rows")?;
        let row = active_row(doc, &rows, row_id)?;
        let order = order_after(&ordered_entries(doc, &rows, Some(row_id)), after, false)?;
        doc.put(&row, "order", order.as_str())?;
        Ok(())
    }

    pub fn archive_table_row(&mut self, table_id: &str, row_id: &str) -> Result<()> {
        let block = self.table_block(table_id)?;
        let doc = self.tracked.doc_mut();
        let rows = map_at(doc, &block, "rows")?;
        let row = active_row(doc, &rows, row_id)?;
        doc.put(&row, "archived_at", now_ms())?;
        Ok(())
    }

    /// Splices cell text using Unicode scalar offsets, as with block text.
    #[expect(
        clippy::too_many_arguments,
        reason = "legacy: over the complexity limit; shrink it, never grow it"
    )]
    pub fn replace_table_cell(
        &mut self,
        table_id: &str,
        row_id: &str,
        column: &str,
        start: usize,
        end: usize,
        insert: &str,
    ) -> Result<()> {
        let block = self.table_block(table_id)?;
        let doc = self.tracked.doc_mut();
        let rows = map_at(doc, &block, "rows")?;
        let row = active_row(doc, &rows, row_id)?;
        if !column_keys(doc, &block, &rows)
            .iter()
            .any(|key| key == column)
        {
            return Err(Error::InvalidBoardEdit(format!(
                "column {column} is missing"
            )));
        }
        let cell_map = map_at(doc, &row, "cells").ok();
        let existing = match cell_map
            .as_ref()
            .map(|map| doc.get(map, column))
            .transpose()?
            .flatten()
        {
            Some((Value::Object(ObjType::Text), text)) => Some(text),
            Some(_) => return Err(Error::MalformedDoc("table cell is not Text".to_owned())),
            None => None,
        };
        let len = existing.as_ref().map(|text| doc.length(text)).unwrap_or(0);
        if start > end || end > len {
            return Err(Error::InvalidBoardEdit(format!(
                "text range {start}..{end} is outside 0..{len}"
            )));
        }
        if start == end && insert.is_empty() {
            return Ok(());
        }
        let text = match existing {
            Some(text) => text,
            None => {
                let map = cells(doc, &row)?;
                doc.put_object(&map, column, ObjType::Text)?
            }
        };
        doc.splice_text(&text, start, (end - start) as isize, insert)?;
        Ok(())
    }
}

fn active_row(doc: &AutoCommit, rows: &ObjId, id: &str) -> Result<ObjId> {
    map_at(doc, rows, id)
        .ok()
        .filter(|row| !is_archived(doc, row) && read_order(doc, row).is_some())
        .ok_or_else(|| Error::InvalidBoardEdit(format!("row {id} is missing or archived")))
}

fn cells(doc: &mut AutoCommit, row: &ObjId) -> Result<ObjId> {
    match doc.get(row, "cells")? {
        Some((Value::Object(ObjType::Map), map)) => Ok(map),
        None => Ok(doc.put_object(row, "cells", ObjType::Map)?),
        Some(_) => Err(Error::MalformedDoc("row cells is not a map".to_owned())),
    }
}

struct OrderedEntry {
    id: String,
    order: String,
    object: ObjId,
}

fn ordered_entries(doc: &AutoCommit, map: &ObjId, skip: Option<&str>) -> Vec<OrderedEntry> {
    let mut entries: Vec<_> = doc
        .map_range(map, ..)
        .filter_map(|item| {
            if Some(item.key.as_ref()) == skip
                || !matches!(item.value, ValueRef::Object(ObjType::Map))
            {
                return None;
            }
            let object = item.id();
            if is_archived(doc, &object) {
                return None;
            }
            Some(OrderedEntry {
                id: item.key.into_owned(),
                order: read_order(doc, &object)?,
                object,
            })
        })
        .collect();
    entries.sort_by(|a, b| a.order.cmp(&b.order).then_with(|| a.id.cmp(&b.id)));
    entries
}

fn order_after(entries: &[OrderedEntry], after: Option<&str>, append: bool) -> Result<String> {
    let lower = if append {
        entries.last()
    } else if let Some(id) = after {
        Some(entries.iter().find(|entry| entry.id == id).ok_or_else(|| {
            Error::InvalidBoardEdit(format!("row {id} is missing, archived, or being moved"))
        })?)
    } else {
        None
    };
    let upper = entries
        .iter()
        .find(|entry| lower.is_none_or(|lower| entry.order > lower.order));
    key_between(
        lower.map(|entry| entry.order.as_str()),
        upper.map(|entry| entry.order.as_str()),
    )
    .ok_or_else(|| Error::MalformedDoc("table order keys cannot be split".to_owned()))
}

fn column_keys(doc: &AutoCommit, block: &ObjId, rows: &ObjId) -> Vec<String> {
    let explicit = map_at(doc, block, "columns")
        .map(|columns| ordered_entries(doc, &columns, None))
        .unwrap_or_default();
    let mut legacy = BTreeSet::new();
    for item in doc.map_range(rows, ..) {
        if let Ok(cells) = map_at(doc, &item.id(), "cells") {
            legacy.extend(doc.keys(cells));
        }
    }
    for entry in &explicit {
        legacy.remove(&entry.id);
    }
    legacy
        .into_iter()
        .chain(explicit.into_iter().map(|entry| entry.id))
        .collect()
}
