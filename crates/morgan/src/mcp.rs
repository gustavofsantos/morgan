//! `morgan mcp`: the MCP server Claude Code spawns over stdio.
//! It reuses `morgan-core`, so a tool call changes data the same way the app does.

use std::sync::Mutex;

use morgan_core::Store;
use rmcp::{
    ErrorData, ServerHandler, ServiceExt, handler::server::wrapper::Json, schemars, tool, tool_handler,
    tool_router,
};
use serde::Serialize;

pub struct MorganMcp {
    store: Mutex<Store>,
}

#[derive(Serialize, schemars::JsonSchema)]
pub struct Health {
    version: String,
    store_path: String,
    journal_mode: String,
    schema_version: i64,
}

#[tool_router]
impl MorganMcp {
    #[tool(description = "Report the Morgan version and the state of its local store")]
    fn health(&self) -> Result<Json<Health>, ErrorData> {
        let store = self.store.lock().map_err(|_| ErrorData::internal_error("store lock poisoned", None))?;
        let status = store.status().map_err(|e| ErrorData::internal_error(e.to_string(), None))?;
        Ok(Json(Health {
            version: morgan_core::VERSION.to_owned(),
            store_path: status.path.display().to_string(),
            journal_mode: status.journal_mode,
            schema_version: status.schema_version,
        }))
    }
}

#[tool_handler(
    name = "morgan",
    instructions = "Morgan: local boards, documents and tags. Tools act on the same store as the desktop app."
)]
impl ServerHandler for MorganMcp {}

/// Serves MCP on stdin/stdout until the client disconnects.
/// Stdout carries protocol frames only; diagnostics go to stderr.
pub fn run() -> anyhow::Result<()> {
    let store = Store::open_default()?;
    let runtime = tokio::runtime::Builder::new_multi_thread().enable_all().build()?;
    runtime.block_on(async {
        let server = MorganMcp { store: Mutex::new(store) };
        let service = server.serve(rmcp::transport::stdio()).await?;
        service.waiting().await?;
        anyhow::Ok(())
    })
}
