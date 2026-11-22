//! Blocks that a person and an agent both changed within a short window: the conflict card's
//! data. Read from the doc's recent changes and who wrote each ([`ChangeOrigin`]); dismissals are
//! the one table written.

use std::collections::{BTreeMap, BTreeSet};

use automerge::{AutoCommit, ChangeHash, Patch, PatchAction};
use rusqlite::params;
use serde::Serialize;

use crate::attribution::ChangeOrigin;
use crate::blocks::BlockType;
use crate::board::{Content, TrackedDoc, now_ms};
use crate::changes::{TargetKind, block_text, doc_at, prop_key, touched_targets};
use crate::{Error, Result, Store, replay_doc};

/// Two edits to one block this close together are a conflict worth showing.
pub const CONFLICT_WINDOW_MS: i64 = 40_000;
/// Conflicts older than this are not looked for: the log is not replayed for old edits.
const CONFLICT_LOOKBACK_MS: i64 = 10 * 60 * 1000;

/// Blocks a change added: a new entry in the `blocks` map, not an edit inside one.
fn created_blocks(patches: &[Patch]) -> BTreeSet<String> {
    patches
        .iter()
        .filter_map(|patch| match (&patch.path[..], &patch.action) {
            ([(_, prop)], PatchAction::PutMap { key, .. })
                if prop_key(prop).and_then(TargetKind::from_key) == Some(TargetKind::Block) =>
            {
                Some(key.clone())
            }
            _ => None,
        })
        .collect()
}

/// A block a person and an agent both changed within [`CONFLICT_WINDOW_MS`] of each other.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct BlockConflict {
    /// `<block id>@<agent change hash>`; stable until the conflict is dismissed.
    pub id: String,
    pub doc_id: String,
    pub block_id: String,
    /// The in-app session behind the agent's change; none for `morgan mcp`.
    pub session_id: Option<String>,
    /// The agent's name, as the app shows it.
    pub writer: String,
    /// The block as the agent found it, as the agent left it, as the person left it, and now.
    pub before: String,
    pub agent: String,
    pub person: String,
    pub current: String,
    /// When the later of the two edits happened, in ms.
    pub detected_at: i64,
}

/// Automerge stamps seconds in the UI replica and milliseconds in the core.
fn change_ms(timestamp: i64) -> i64 {
    if timestamp < 100_000_000_000 {
        timestamp * 1000
    } else {
        timestamp
    }
}

struct Touch {
    hash: ChangeHash,
    deps: Vec<ChangeHash>,
    at: i64,
    origin: ChangeOrigin,
}

fn block_text_at(doc: &mut AutoCommit, heads: &[ChangeHash], block_id: &str) -> String {
    let Ok(past) = doc_at(doc, heads) else {
        return String::new();
    };
    let content = Content {
        tracked: TrackedDoc::loaded("past".to_owned(), past),
    };
    content
        .blocks()
        .iter()
        .find(|block| block.id == block_id)
        .map(block_text)
        .unwrap_or_default()
}

impl Store {
    /// Blocks of a document that a person and an agent changed within the window, not yet
    /// dismissed. Only recent changes are looked at, so this stays cheap on a long log.
    pub fn doc_conflicts(&self, doc_id: &str) -> Result<Vec<BlockConflict>> {
        let mut doc = replay_doc(&self.conn, doc_id)?;
        let since = now_ms() - CONFLICT_LOOKBACK_MS;
        let recent: Vec<Touch> = doc
            .get_changes(&[])
            .into_iter()
            .filter(|change| change_ms(change.timestamp()) >= since)
            .map(|change| Touch {
                hash: change.hash(),
                deps: change.deps().to_vec(),
                at: change_ms(change.timestamp()),
                origin: ChangeOrigin::of(change.message()),
            })
            .collect();
        let mut by_block: BTreeMap<String, Vec<&Touch>> = BTreeMap::new();
        for touch in &recent {
            let patches = doc.diff(&touch.deps, &[touch.hash]);
            // Adding a block is not changing it: nobody had text in it to disagree about.
            let created = created_blocks(&patches);
            for (kind, id) in touched_targets(&patches) {
                if kind == TargetKind::Block && !created.contains(&id) {
                    by_block.entry(id).or_default().push(touch);
                }
            }
        }
        let dismissed = self.dismissed_conflicts(doc_id)?;
        let mut out = Vec::new();
        for (block_id, touches) in by_block {
            // The latest agent change that a person's change came close to.
            let pair = touches
                .iter()
                .filter(|a| a.origin.is_agent())
                .flat_map(|a| {
                    touches
                        .iter()
                        .filter(|p| {
                            !p.origin.is_agent() && (p.at - a.at).abs() <= CONFLICT_WINDOW_MS
                        })
                        .map(move |p| (*a, *p))
                })
                .max_by_key(|(a, p)| a.at.max(p.at));
            let Some((agent, person)) = pair else {
                continue;
            };
            if dismissed.contains(&(block_id.clone(), agent.hash.to_string())) {
                continue;
            }
            let writer = match agent.origin.session() {
                Some(turn) => self
                    .session(&turn.session_id)
                    .map(|session| session.title)
                    .unwrap_or_else(|_| "Agent".to_owned()),
                None => "Agent".to_owned(),
            };
            let heads = doc.get_heads();
            let current = block_text_at(&mut doc, &heads, &block_id);
            out.push(BlockConflict {
                id: format!("{block_id}@{}", agent.hash),
                doc_id: doc_id.to_owned(),
                before: block_text_at(&mut doc, &agent.deps, &block_id),
                agent: block_text_at(&mut doc, &[agent.hash], &block_id),
                person: block_text_at(&mut doc, &[person.hash], &block_id),
                current,
                block_id,
                session_id: agent.origin.session().map(|turn| turn.session_id.clone()),
                writer,
                detected_at: agent.at.max(person.at),
            });
        }
        out.sort_by(|a, b| b.detected_at.cmp(&a.detected_at).then(a.id.cmp(&b.id)));
        Ok(out)
    }

    fn dismissed_conflicts(&self, doc_id: &str) -> Result<BTreeSet<(String, String)>> {
        let mut statement = self
            .conn
            .prepare("SELECT block_id, agent_hash FROM dismissed_conflicts WHERE doc_id = ?1")?;
        let rows = statement.query_map([doc_id], |row| Ok((row.get(0)?, row.get(1)?)))?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    /// Hides a conflict. It does not come back for the same agent change.
    pub fn dismiss_conflict(&self, doc_id: &str, conflict_id: &str) -> Result<()> {
        let (block_id, agent_hash) = conflict_id
            .split_once('@')
            .ok_or_else(|| Error::InvalidBoardEdit("not a conflict id".to_owned()))?;
        self.conn.execute(
            "INSERT OR IGNORE INTO dismissed_conflicts (doc_id, block_id, agent_hash) VALUES (?1, ?2, ?3)",
            params![doc_id, block_id, agent_hash],
        )?;
        Ok(())
    }

    /// Keeps both versions as whole blocks: the block goes back to the person's version and the
    /// agent's version is added right below it, signed with the agent's name. Then the conflict
    /// is dismissed. Nothing either wrote is lost.
    pub fn keep_both(&mut self, doc_id: &str, conflict_id: &str) -> Result<()> {
        let conflict = self
            .doc_conflicts(doc_id)?
            .into_iter()
            .find(|conflict| conflict.id == conflict_id)
            .ok_or_else(|| {
                Error::InvalidBoardEdit("that conflict is already resolved".to_owned())
            })?;
        self.edit_doc(doc_id, None, |content| {
            let block = content
                .blocks()
                .into_iter()
                .find(|block| block.id == conflict.block_id)
                .ok_or_else(|| Error::InvalidBoardEdit("the block is gone".to_owned()))?;
            if block.block_type != BlockType::Table && block.text != conflict.person {
                let len = block.text.chars().count();
                content.replace_text(&block.id, 0, len, &conflict.person)?;
            }
            let copy = content.insert_block(Some(&block.id), block.block_type, &conflict.agent)?;
            content.set_attr(
                &copy,
                "author",
                crate::blocks::Attr::Str(conflict.writer.clone()),
            )?;
            Ok(())
        })?;
        self.dismiss_conflict(doc_id, conflict_id)
    }
}
