//! `health`: the version and the state of the local store.

use rmcp::schemars;
use serde::Serialize;

use crate::registry::{Tool, ToolContext, ToolError};

#[derive(Serialize, schemars::JsonSchema)]
pub(crate) struct Health {
    version: String,
    store_path: String,
    journal_mode: String,
    schema_version: i64,
}

pub(crate) fn register(tools: &mut Vec<Tool>) {
    tools.push(Tool::without_args(
        "health",
        "Report the Morgan version and the state of its local store",
        health,
    ));
}

fn health(cx: &mut ToolContext<'_>) -> Result<Health, ToolError> {
    let status = cx.store.status()?;
    Ok(Health {
        version: morgan_core::VERSION.to_owned(),
        store_path: status.path.display().to_string(),
        journal_mode: status.journal_mode,
        schema_version: status.schema_version,
    })
}
