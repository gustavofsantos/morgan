//! The items of a todo list (#167): `items: Map<item id, Map>` in a `todo` content doc.
//!
//! ```text
//! items[id] = { order, text: Text, checked: bool, checked_at?: i64, due?: str, assignee?: str, archived_at? }
//! ```
//!
//! Like blocks, items are ordered by the fractional `order` string, never by position, so a move
//! writes only `order` and a concurrent edit of the item's text is kept. Ticking writes `checked`
//! and `checked_at` together. Removing an item sets `archived_at`; nothing is deleted. The list's
//! title is the doc's `title` Text. Reads skip items without a valid `order`.

use automerge::{ObjId, ObjType, ROOT, ReadDoc, ScalarValue, Value, transaction::Transactable};

use crate::board::{Content, NodeKind, get_str, is_archived, map_at, new_id, now_ms};
use crate::fractional::{is_order_key, key_between};
use crate::{Error, Result};

/// One active item of a todo list.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TodoItem {
    pub id: String,
    pub order: String,
    pub text: String,
    pub checked: bool,
    /// When it was last ticked, in ms since the epoch; `None` while unchecked.
    pub checked_at: Option<i64>,
    pub due: Option<String>,
    pub assignee: Option<String>,
}

/// A change to an optional text field of an item: leave it, set it, or clear it.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub enum FieldEdit {
    #[default]
    Keep,
    Set(String),
    Clear,
}

impl Content {
    fn require_todo(&self) -> Result<()> {
        if self.kind() == Some(NodeKind::Todo) {
            Ok(())
        } else {
            Err(Error::InvalidBoardEdit(
                "only a todo list has items".to_owned(),
            ))
        }
    }

    fn items_obj(&mut self) -> Result<ObjId> {
        self.require_todo()?;
        let doc = self.tracked.doc_mut();
        match map_at(doc, &ROOT, "items") {
            Ok(obj) => Ok(obj),
            Err(_) => Ok(doc.put_object(ROOT, "items", ObjType::Map)?),
        }
    }

    fn active_item(&self, id: &str) -> Result<ObjId> {
        self.require_todo()?;
        let missing = || Error::InvalidBoardEdit(format!("item {id} is missing or removed"));
        let doc = self.tracked.doc();
        let items = map_at(doc, &ROOT, "items").map_err(|_| missing())?;
        map_at(doc, &items, id)
            .ok()
            .filter(|obj| !is_archived(doc, obj) && read_order(doc, obj).is_some())
            .ok_or_else(missing)
    }

    /// Active items in list order.
    pub fn todo_items(&self) -> Vec<TodoItem> {
        let doc = self.tracked.doc();
        let Ok(items) = map_at(doc, &ROOT, "items") else {
            return Vec::new();
        };
        let mut out: Vec<TodoItem> = doc
            .map_range(&items, ..)
            .filter_map(|entry| {
                let automerge::ValueRef::Object(ObjType::Map) = entry.value else {
                    return None;
                };
                let obj = entry.id();
                if is_archived(doc, &obj) {
                    return None;
                }
                read_item(self, entry.key.to_string(), &obj)
            })
            .collect();
        out.sort_by(|a, b| a.order.cmp(&b.order).then_with(|| a.id.cmp(&b.id)));
        out
    }

    /// Adds an item after `after` (`None` puts it first) and returns its id.
    pub fn add_todo_item(&mut self, after: Option<&str>, text: &str) -> Result<String> {
        let items = self.items_obj()?;
        let order = self.item_order_after(after, None)?;
        let id = new_id();
        let doc = self.tracked.doc_mut();
        let item = doc.put_object(&items, id.as_str(), ObjType::Map)?;
        doc.put(&item, "order", order.as_str())?;
        doc.put(&item, "checked", false)?;
        let text_obj = doc.put_object(&item, "text", ObjType::Text)?;
        doc.splice_text(&text_obj, 0, 0, text)?;
        Ok(id)
    }

    /// Replaces the characters `start..end` (Unicode scalar offsets) of an item's text.
    pub fn replace_todo_text(
        &mut self,
        id: &str,
        range: (usize, usize),
        insert: &str,
    ) -> Result<()> {
        let text_obj = self.item_text(id)?;
        let doc = self.tracked.doc_mut();
        let len = doc.length(&text_obj);
        let (start, end) = range;
        if start > end || end > len {
            return Err(Error::InvalidBoardEdit(format!(
                "text range {start}..{end} is outside 0..{len}"
            )));
        }
        doc.splice_text(&text_obj, start, (end - start) as isize, insert)?;
        Ok(())
    }

    /// Sets an item's whole text, touching only the characters that differ so a concurrent edit
    /// of the same text still merges.
    pub fn set_todo_text(&mut self, id: &str, text: &str) -> Result<()> {
        let text_obj = self.item_text(id)?;
        let doc = self.tracked.doc_mut();
        let old: Vec<char> = doc.text(&text_obj)?.chars().collect();
        let new: Vec<char> = text.chars().collect();
        let prefix = old.iter().zip(&new).take_while(|(a, b)| a == b).count();
        let suffix = old[prefix..]
            .iter()
            .rev()
            .zip(new[prefix..].iter().rev())
            .take_while(|(a, b)| a == b)
            .count();
        let removed = old.len() - prefix - suffix;
        let inserted: String = new[prefix..new.len() - suffix].iter().collect();
        if removed > 0 || !inserted.is_empty() {
            doc.splice_text(&text_obj, prefix, removed as isize, &inserted)?;
        }
        Ok(())
    }

    /// Ticks or unticks an item; `checked_at` is stamped on a tick and removed on an untick.
    /// Setting what is already set writes nothing.
    pub fn set_todo_checked(&mut self, id: &str, checked: bool) -> Result<()> {
        let item = self.active_item(id)?;
        let doc = self.tracked.doc_mut();
        let current = matches!(
            doc.get(&item, "checked")?,
            Some((Value::Scalar(value), _)) if matches!(value.as_ref(), ScalarValue::Boolean(true))
        );
        if current == checked {
            return Ok(());
        }
        doc.put(&item, "checked", checked)?;
        if checked {
            doc.put(&item, "checked_at", now_ms())?;
        } else {
            doc.delete(&item, "checked_at")?;
        }
        Ok(())
    }

    /// Sets, clears or keeps an item's `due` and `assignee`.
    pub fn set_todo_fields(
        &mut self,
        id: &str,
        due: &FieldEdit,
        assignee: &FieldEdit,
    ) -> Result<()> {
        let item = self.active_item(id)?;
        let doc = self.tracked.doc_mut();
        for (key, edit) in [("due", due), ("assignee", assignee)] {
            match edit {
                FieldEdit::Keep => {}
                FieldEdit::Set(value) => doc.put(&item, key, value.as_str())?,
                FieldEdit::Clear => {
                    if doc.get(&item, key)?.is_some() {
                        doc.delete(&item, key)?;
                    }
                }
            }
        }
        Ok(())
    }

    /// Moves an item after `after` (`None` puts it first). Writes only `order`.
    pub fn move_todo_item(&mut self, id: &str, after: Option<&str>) -> Result<()> {
        let item = self.active_item(id)?;
        if after == Some(id) {
            return Err(Error::InvalidBoardEdit(
                "an item cannot move after itself".to_owned(),
            ));
        }
        let order = self.item_order_after(after, Some(id))?;
        self.tracked.doc_mut().put(&item, "order", order.as_str())?;
        Ok(())
    }

    /// Removes an item from the list: `archived_at` is set, nothing is deleted.
    pub fn archive_todo_item(&mut self, id: &str) -> Result<()> {
        let item = self.active_item(id)?;
        self.tracked.doc_mut().put(&item, "archived_at", now_ms())?;
        Ok(())
    }

    fn item_text(&self, id: &str) -> Result<ObjId> {
        let item = self.active_item(id)?;
        match self.tracked.doc().get(&item, "text")? {
            Some((Value::Object(ObjType::Text), obj)) => Ok(obj),
            _ => Err(Error::InvalidBoardEdit(format!("item {id} has no text"))),
        }
    }

    /// A key that sorts right after `after` among active items, ignoring `skip`.
    fn item_order_after(&self, after: Option<&str>, skip: Option<&str>) -> Result<String> {
        let items: Vec<(String, String)> = self
            .todo_items()
            .into_iter()
            .filter(|item| Some(item.id.as_str()) != skip)
            .map(|item| (item.id, item.order))
            .collect();
        let (lower, upper) = match after {
            None => (None, items.first().map(|(_, order)| order.as_str())),
            Some(id) => {
                let index = items
                    .iter()
                    .position(|(item_id, _)| item_id == id)
                    .ok_or_else(|| {
                        Error::InvalidBoardEdit(format!("item {id} is missing or removed"))
                    })?;
                (
                    Some(items[index].1.as_str()),
                    items.get(index + 1).map(|(_, order)| order.as_str()),
                )
            }
        };
        key_between(lower, upper)
            .ok_or_else(|| Error::MalformedDoc("item order keys cannot be split".to_owned()))
    }

    /// A new content doc with this one's text, and for a todo list its items under new ids.
    /// Used when a node that owns its content is copied.
    pub(crate) fn duplicate_owned(&self, kind: NodeKind) -> Result<Content> {
        let mut fresh = Content::create(kind, &self.text())?;
        if kind != NodeKind::Todo {
            return Ok(fresh);
        }
        let mut after: Option<String> = None;
        for item in self.todo_items() {
            let id = fresh.add_todo_item(after.as_deref(), &item.text)?;
            if item.checked {
                fresh.set_todo_checked(&id, true)?;
            }
            fresh.set_todo_fields(
                &id,
                &item.due.map_or(FieldEdit::Keep, FieldEdit::Set),
                &item.assignee.map_or(FieldEdit::Keep, FieldEdit::Set),
            )?;
            after = Some(id);
        }
        Ok(fresh)
    }

    /// The list's progress as `(ticked, total)` over active items.
    pub fn todo_progress(&self) -> (usize, usize) {
        let items = self.todo_items();
        (
            items.iter().filter(|item| item.checked).count(),
            items.len(),
        )
    }
}

fn read_order(doc: &automerge::AutoCommit, obj: &ObjId) -> Option<String> {
    get_str(doc, obj, "order").filter(|order| is_order_key(order))
}

fn read_item(content: &Content, id: String, obj: &ObjId) -> Option<TodoItem> {
    let doc = content.tracked.doc();
    let order = read_order(doc, obj)?;
    let text = match doc.get(obj, "text").ok()? {
        Some((Value::Object(ObjType::Text), text)) => doc.text(&text).ok()?,
        _ => String::new(),
    };
    let checked = matches!(
        doc.get(obj, "checked").ok()?,
        Some((Value::Scalar(value), _)) if matches!(value.as_ref(), ScalarValue::Boolean(true))
    );
    let checked_at = match doc.get(obj, "checked_at").ok()? {
        Some((Value::Scalar(value), _)) => match value.as_ref() {
            ScalarValue::Int(ms) => Some(*ms),
            _ => None,
        },
        _ => None,
    };
    Some(TodoItem {
        id,
        order,
        text,
        checked,
        checked_at: checked_at.filter(|_| checked),
        due: get_str(doc, obj, "due"),
        assignee: get_str(doc, obj, "assignee"),
    })
}
