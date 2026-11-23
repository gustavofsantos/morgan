//! Board records as an append-only op log in SQLite (`board_ops`), resolved last-writer-wins per
//! field. Shape, contract and reasons: docs/data-model.md, "Board op log".
//!
//! Every write goes through [`Store::write_board_ops`]. Ops take their `seq` from the change
//! sequence shared with `doc_changes` (see `sequence`), so one cursor follows both. A snapshot is
//! cached every `snapshot::SNAPSHOT_EVERY` ops per board; the ops themselves are never deleted.

pub(crate) mod boards_op;
pub(crate) mod duplicate;
pub(crate) mod history;
mod history_summary;
pub(crate) mod index;
pub(crate) mod items;
pub(crate) mod migrate;
pub(crate) mod opened;
pub(crate) mod placements;
pub(crate) mod read;
pub mod region;
pub(crate) mod resolve;
mod restore;
pub(crate) mod revert;
pub(crate) mod sequence;
pub(crate) mod snapshot;
pub(crate) mod tags;
pub(crate) mod turn_diff;
pub(crate) mod turns;
pub(crate) mod validate;
pub(crate) mod write;

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::{Result, Store};

pub use history::{
    DEFAULT_HISTORY_LIMIT, HistoryEntry, HistoryPage, HistoryWriter, MAX_HISTORY_LIMIT,
};
pub use items::{ItemUpdate, NewItem};
pub use resolve::Record;

/// One record patch a caller asks for. The core fills in `prev`, the seq, actor and time.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct OpInput {
    pub record_id: String,
    pub record_type: String,
    /// Field to new value. `null` unsets the field. The first op on a record sets `type`.
    pub set: Map<String, Value>,
}

/// One op as stored, for polling and history.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardOp {
    pub seq: i64,
    pub record_id: String,
    pub record_type: String,
    pub set: Map<String, Value>,
    /// The values the op replaced, under the same keys; `null` where the field was absent.
    pub prev: Map<String, Value>,
    pub batch_id: String,
    pub actor: String,
    /// `session:<id> turn:<n>`, `mcp:claude-code`, or `null` for the person in the app.
    pub message: Option<String>,
    /// Milliseconds since the Unix epoch.
    pub ts: i64,
}

/// The first and last `seq` a batch took.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SeqRange {
    pub seq_first: i64,
    pub seq_last: i64,
}

/// A board's records at one point in the log, with the content docs its nodes point at.
#[derive(Debug)]
pub struct BoardRecords {
    pub board_id: String,
    /// Record id to record, for every record of a known type.
    pub records: BTreeMap<String, Record>,
    /// Content doc id to its Automerge bytes (`save`), for document and post-it nodes.
    pub contents: BTreeMap<String, Vec<u8>>,
    /// The store's latest `seq` when the records were read. A poll from here sees every later op.
    pub cursor: i64,
}

impl Store {
    /// Writes one batch of record ops in one transaction, attributed to the thread's attribution
    /// scope (the person when there is none). Returns the seq range the batch took.
    pub fn write_board_ops(
        &mut self,
        board_id: &str,
        batch_id: &str,
        ops: &[OpInput],
    ) -> Result<SeqRange> {
        let _span = tracing::info_span!("core.write_board_ops", ops = ops.len()).entered();
        let writer = write::Writer::current();
        let tx = self
            .conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let range = write::write_batch(&tx, board_id, batch_id, ops, &writer)?;
        tx.commit()?;
        Ok(range)
    }
}
