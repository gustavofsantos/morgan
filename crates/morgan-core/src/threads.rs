//! Document-owned comment threads, shared by the desktop and MCP peers.
use crate::board::{Content, NodeKind, get_str, map_at, new_id, now_ms};
use crate::{Error, Result};
use automerge::{ObjId, ObjType, ROOT, ReadDoc, ScalarValue, Value, transaction::Transactable};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ThreadAnchor {
    pub document: String,
    pub block: Option<String>,
    pub quote: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ThreadContext {
    pub label: String,
    pub location: String,
    pub excerpt: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ThreadMessage {
    pub id: String,
    pub body: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Thread {
    pub id: String,
    pub anchor: ThreadAnchor,
    pub context: ThreadContext,
    pub messages: Vec<ThreadMessage>,
    pub resolved: bool,
    pub created_at: i64,
    pub target_missing: bool,
}

fn integer(doc: &automerge::AutoCommit, obj: &ObjId, field: &str) -> Option<i64> {
    match doc.get(obj, field).ok()??.0 {
        Value::Scalar(v) => match v.as_ref() {
            ScalarValue::Int(n) => Some(*n),
            _ => None,
        },
        _ => None,
    }
}
fn boolean(doc: &automerge::AutoCommit, obj: &ObjId, field: &str) -> Option<bool> {
    match doc.get(obj, field).ok()??.0 {
        Value::Scalar(v) => match v.as_ref() {
            ScalarValue::Boolean(v) => Some(*v),
            _ => None,
        },
        _ => None,
    }
}

impl Content {
    /// All readable threads, including resolved threads, with their current target state.
    pub fn threads(&self) -> Vec<Thread> {
        let doc = self.tracked.doc();
        let Ok(threads) = map_at(doc, &ROOT, "threads") else {
            return Vec::new();
        };
        let blocks = self.blocks();
        let mut result: Vec<_> = doc
            .map_range(&threads, ..)
            .filter_map(|entry| {
                let automerge::ValueRef::Object(ObjType::Map) = entry.value else {
                    return None;
                };
                let obj = entry.id();
                let anchor_obj = map_at(doc, &obj, "anchor").ok()?;
                let anchor = ThreadAnchor {
                    document: get_str(doc, &anchor_obj, "document")?,
                    block: get_str(doc, &anchor_obj, "block"),
                    quote: get_str(doc, &anchor_obj, "quote"),
                };
                let context_obj = map_at(doc, &obj, "context").ok()?;
                let context = ThreadContext {
                    label: get_str(doc, &context_obj, "label")?,
                    location: get_str(doc, &context_obj, "location")?,
                    excerpt: get_str(doc, &context_obj, "excerpt")?,
                };
                let messages_obj = match doc.get(&obj, "messages").ok()?? {
                    (Value::Object(ObjType::List), id) => id,
                    _ => return None,
                };
                let messages = (0..doc.length(&messages_obj))
                    .filter_map(|i| {
                        let (Value::Object(ObjType::Map), m) = doc.get(&messages_obj, i).ok()??
                        else {
                            return None;
                        };
                        Some(ThreadMessage {
                            id: get_str(doc, &m, "id")?,
                            body: get_str(doc, &m, "body")?,
                            created_at: integer(doc, &m, "created_at")?,
                        })
                    })
                    .collect();
                let target_missing = anchor.block.as_ref().is_some_and(|id| {
                    match blocks.iter().find(|block| &block.id == id) {
                        Some(block) => anchor
                            .quote
                            .as_ref()
                            .is_some_and(|quote| !block.text.contains(quote)),
                        None => true,
                    }
                });
                Some(Thread {
                    id: entry.key.to_string(),
                    anchor,
                    context,
                    messages,
                    resolved: boolean(doc, &obj, "resolved")?,
                    created_at: integer(doc, &obj, "created_at")?,
                    target_missing,
                })
            })
            .collect();
        result.sort_by(|a: &Thread, b: &Thread| {
            a.created_at
                .cmp(&b.created_at)
                .then_with(|| a.id.cmp(&b.id))
        });
        result
    }

    /// Create an anchored thread with its first message and captured context.
    pub fn create_thread(
        &mut self,
        anchor: ThreadAnchor,
        context: ThreadContext,
        body: &str,
    ) -> Result<String> {
        if self.kind() != Some(NodeKind::Doc)
            || anchor.document != self.id()
            || body.trim().is_empty()
            || anchor.quote.as_ref().is_some_and(|q| q.is_empty())
            || (anchor.quote.is_some() && anchor.block.is_none())
        {
            return Err(Error::InvalidBoardEdit(
                "invalid thread anchor or empty message".into(),
            ));
        }
        if let Some(id) = &anchor.block {
            let block = self
                .blocks()
                .into_iter()
                .find(|b| &b.id == id)
                .ok_or_else(|| Error::InvalidBoardEdit("thread block is missing".into()))?;
            if anchor
                .quote
                .as_ref()
                .is_some_and(|q| !block.text.contains(q))
            {
                return Err(Error::InvalidBoardEdit("thread quote is missing".into()));
            }
        }
        let doc = self.tracked.doc_mut();
        let threads = match map_at(doc, &ROOT, "threads") {
            Ok(map) => map,
            Err(_) => doc.put_object(ROOT, "threads", ObjType::Map)?,
        };
        let id = new_id();
        let obj = doc.put_object(&threads, id.as_str(), ObjType::Map)?;
        let a = doc.put_object(&obj, "anchor", ObjType::Map)?;
        doc.put(&a, "document", anchor.document.as_str())?;
        if let Some(block) = anchor.block {
            doc.put(&a, "block", block.as_str())?;
        }
        if let Some(quote) = anchor.quote {
            doc.put(&a, "quote", quote.as_str())?;
        }
        let c = doc.put_object(&obj, "context", ObjType::Map)?;
        doc.put(&c, "label", context.label.as_str())?;
        doc.put(&c, "location", context.location.as_str())?;
        doc.put(&c, "excerpt", context.excerpt.as_str())?;
        let messages = doc.put_object(&obj, "messages", ObjType::List)?;
        let m = doc.insert_object(&messages, 0, ObjType::Map)?;
        doc.put(&m, "id", new_id().as_str())?;
        doc.put(&m, "body", body)?;
        let now = now_ms();
        doc.put(&m, "created_at", now)?;
        doc.put(&obj, "created_at", now)?;
        doc.put(&obj, "resolved", false)?;
        Ok(id)
    }

    pub fn reply_thread(&mut self, thread_id: &str, body: &str) -> Result<()> {
        if body.trim().is_empty() {
            return Err(Error::InvalidBoardEdit("empty message".into()));
        }
        let doc = self.tracked.doc_mut();
        let threads = map_at(doc, &ROOT, "threads")?;
        let thread = map_at(doc, &threads, thread_id)?;
        let (Value::Object(ObjType::List), messages) = doc
            .get(&thread, "messages")?
            .ok_or_else(|| Error::MalformedDoc("thread messages missing".into()))?
        else {
            return Err(Error::MalformedDoc("thread messages malformed".into()));
        };
        let index = doc.length(&messages);
        let message = doc.insert_object(&messages, index, ObjType::Map)?;
        doc.put(&message, "id", new_id().as_str())?;
        doc.put(&message, "body", body)?;
        doc.put(&message, "created_at", now_ms())?;
        Ok(())
    }

    pub fn resolve_thread(&mut self, thread_id: &str, resolved: bool) -> Result<()> {
        let doc = self.tracked.doc_mut();
        let threads = map_at(doc, &ROOT, "threads")?;
        let thread = map_at(doc, &threads, thread_id)?;
        doc.put(&thread, "resolved", resolved)?;
        Ok(())
    }
}
