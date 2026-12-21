//! Approval requests (pedidos): the outbox of a support factory inside Morgan. An agent that wants to
//! write outside (comment on a ticket, reprocess a queue) parks the exact payload and its run ends; the
//! person approves or rejects that payload, by its hash; a runner outside Morgan claims what was
//! approved, checks the hash, executes it with its own credential and records how it went. Every
//! outcome becomes a message in the thread, which wakes the agent.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::items::{Author, Millis};

/// One approval request, `morgan://request/<id>`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct ApprovalRequest {
    pub id: String,
    pub address: String,
    /// The thread where every outcome becomes a message.
    pub thread_id: String,
    /// The agent whose mailbox holds the thread.
    pub agent_id: String,
    /// What it does, free text the runner understands: `jira.comment`, `dlq.reprocess`.
    pub kind: String,
    /// What it acts on: `jira:SUP-123`.
    pub target: String,
    /// One line for the person.
    pub summary: String,
    /// The exact JSON the runner executes.
    #[cfg_attr(feature = "ts", ts(type = "unknown"))]
    pub payload: Value,
    /// `sha256:` and the hex SHA-256 of the canonical payload, fixed when parked.
    pub hash: String,
    pub state: RequestState,
    /// Who parked it.
    pub author: Author,
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub created_at: Millis,
    /// Still parked after this, it expires.
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub expires_at: Millis,
    /// When the person approved or rejected it.
    #[cfg_attr(feature = "ts", ts(type = "number | null"))]
    pub decided_at: Option<Millis>,
    /// The runner that holds it while executing.
    pub claim: Option<Claim>,
    /// What the runner says it did, or why it failed, or the person's reason to reject.
    pub outcome: Option<String>,
    /// When it was executed, failed or expired.
    #[cfg_attr(feature = "ts", ts(type = "number | null"))]
    pub ended_at: Option<Millis>,
}

/// A runner's hold on an approved request: no other runner takes it until `until`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct Claim {
    pub runner: String,
    #[cfg_attr(feature = "ts", ts(type = "number"))]
    pub until: Millis,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "lowercase")]
pub enum RequestState {
    /// Waiting for the person.
    Parked,
    /// The person approved it; a runner may claim it.
    Approved,
    /// The person said no.
    Rejected,
    /// Nobody decided in time.
    Expired,
    /// A runner holds it and is executing it.
    Claimed,
    /// The runner executed it.
    Executed,
    /// The runner tried and it failed.
    Failed,
}

impl RequestState {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Parked => "parked",
            Self::Approved => "approved",
            Self::Rejected => "rejected",
            Self::Expired => "expired",
            Self::Claimed => "claimed",
            Self::Executed => "executed",
            Self::Failed => "failed",
        }
    }

    pub fn parse(text: &str) -> Option<Self> {
        [
            Self::Parked,
            Self::Approved,
            Self::Rejected,
            Self::Expired,
            Self::Claimed,
            Self::Executed,
            Self::Failed,
        ]
        .into_iter()
        .find(|state| state.as_str() == text)
    }
}

/// The payload's hash: `sha256:` and the hex digest of its canonical JSON (keys sorted, no spaces),
/// so the person's approval, the stored request and the runner's check speak of the same bytes.
pub fn payload_hash(payload: &Value) -> String {
    use sha2::{Digest, Sha256};
    let digest = Sha256::digest(canonical(payload).as_bytes());
    let hex: String = digest.iter().map(|byte| format!("{byte:02x}")).collect();
    format!("sha256:{hex}")
}

/// JSON with every object's keys sorted, whatever order it was written in.
pub fn canonical(value: &Value) -> String {
    match value {
        Value::Object(fields) => {
            let mut keys: Vec<&String> = fields.keys().collect();
            keys.sort();
            let inner: Vec<String> = keys
                .into_iter()
                .map(|key| format!("{}:{}", Value::String(key.clone()), canonical(&fields[key])))
                .collect();
            format!("{{{}}}", inner.join(","))
        }
        Value::Array(items) => {
            let inner: Vec<String> = items.iter().map(canonical).collect();
            format!("[{}]", inner.join(","))
        }
        other => other.to_string(),
    }
}
