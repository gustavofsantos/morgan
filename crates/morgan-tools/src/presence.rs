use morgan_core::presence::{Presence, PresenceInput};
use rmcp::schemars;
use serde::{Deserialize, Serialize};

use crate::doc::doc_ref;

#[derive(Deserialize, schemars::JsonSchema)]
pub struct PublishPresence {
    /// Document ID, or its link (`morgan://doc/<id>`) as copied in the app.
    #[serde(deserialize_with = "doc_ref")]
    #[schemars(with = "String")]
    pub doc_id: String,
    /// Unique, stable ID for this writer during their editing session.
    pub session_id: String,
    pub writer_name: String,
    pub block_id: String,
    /// Selection start in Unicode scalar offsets within the block.
    pub anchor: usize,
    /// Caret in Unicode scalar offsets within the same block.
    pub head: usize,
}

impl From<PublishPresence> for PresenceInput {
    fn from(value: PublishPresence) -> Self {
        Self {
            doc_id: value.doc_id,
            session_id: value.session_id,
            writer_name: value.writer_name,
            block_id: value.block_id,
            anchor: value.anchor,
            head: value.head,
        }
    }
}

#[derive(Serialize, schemars::JsonSchema)]
pub struct DocPresence {
    session_id: String,
    writer_name: String,
    block_id: String,
    anchor: usize,
    head: usize,
}

impl From<Presence> for DocPresence {
    fn from(value: Presence) -> Self {
        Self {
            session_id: value.session_id,
            writer_name: value.writer_name,
            block_id: value.block_id,
            anchor: value.anchor,
            head: value.head,
        }
    }
}
