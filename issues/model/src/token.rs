use serde::{Deserialize, Serialize};

use crate::{IssueKey, Scope};

/// What an agent gets when it asks to write.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Grant {
    pub token: String,
    pub name: String,
    pub scope: Scope,
    /// Issues no other agent may write while the token lives.
    pub holds: Vec<IssueKey>,
    pub expires_in_minutes: u64,
}
