//! `morgan mcp`: the MCP server Claude Code spawns over stdio.
//!
//! A thin adapter: every tool lives in the shared `morgan-tools` registry, which in-app agents
//! use too. This file only speaks MCP (list tools, call a tool, map errors) and owns the store.

use std::sync::Mutex;

use morgan_core::Store;
use morgan_tools::{Actor, Caller, Registry, ToolError};
use rmcp::{
    ErrorData, RoleServer, ServerHandler, ServiceExt,
    model::{
        CallToolRequestParams, CallToolResponse, CallToolResult, ContentBlock, Implementation,
        ListToolsResult, PaginatedRequestParams, ServerCapabilities, ServerConfig, Tool,
    },
    service::RequestContext,
};

struct MorganMcp {
    store: Mutex<Store>,
    registry: Registry,
    caller: Caller,
}

impl MorganMcp {
    fn new(store: Store) -> Self {
        Self {
            store: Mutex::new(store),
            registry: Registry::standard(),
            // Claude Code and other MCP clients are agents: they may use every tool.
            caller: Caller::new(Actor::claude_code()),
        }
    }

    /// Listed by name, as clients have always seen them.
    fn tools(&self) -> Vec<Tool> {
        let mut tools: Vec<Tool> = self
            .registry
            .tools(&self.caller)
            .map(|tool| {
                Tool::new(tool.name(), tool.description(), tool.input_schema().clone())
                    .with_raw_output_schema(tool.output_schema().clone())
            })
            .collect();
        tools.sort_by(|a, b| a.name.cmp(&b.name));
        tools
    }
}

/// Arguments that do not fit the schema come back as a tool result with `isError`, which a model
/// reads and retries; every other failure is a JSON-RPC error.
fn mcp_response(
    result: Result<rmcp::serde_json::Value, ToolError>,
) -> Result<CallToolResponse, ErrorData> {
    match result {
        Ok(value) => Ok(CallToolResult::structured(value).into()),
        Err(ToolError::InvalidArguments(message)) => {
            Ok(CallToolResult::error(vec![ContentBlock::text(message)]).into())
        }
        Err(ToolError::Unknown(message) | ToolError::InvalidParams(message)) => {
            Err(ErrorData::invalid_params(message, None))
        }
        Err(ToolError::Internal(message)) => Err(ErrorData::internal_error(message, None)),
    }
}

impl ServerHandler for MorganMcp {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
            .with_server_info(Implementation::new("morgan", env!("CARGO_PKG_VERSION")))
            .with_instructions(
                "Morgan: local boards, documents and tags. Tools act on the same store as the desktop app.",
            )
    }

    async fn list_tools(
        &self,
        _: Option<PaginatedRequestParams>,
        _: RequestContext<RoleServer>,
    ) -> Result<ListToolsResult, ErrorData> {
        Ok(ListToolsResult::with_all_items(self.tools()))
    }

    async fn call_tool(
        &self,
        request: CallToolRequestParams,
        _: RequestContext<RoleServer>,
    ) -> Result<CallToolResponse, ErrorData> {
        let arguments = request.arguments.map_or(
            rmcp::serde_json::Value::Null,
            rmcp::serde_json::Value::Object,
        );
        let mut store = self
            .store
            .lock()
            .map_err(|_| ErrorData::internal_error("store lock poisoned", None))?;
        mcp_response(
            self.registry
                .call(&mut store, &self.caller, &request.name, arguments),
        )
    }
}

/// Serves MCP on stdin/stdout until the client disconnects.
/// Stdout carries protocol frames only; diagnostics go to stderr.
pub fn run() -> anyhow::Result<()> {
    let store = Store::open_default()?;
    let runtime = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()?;
    runtime.block_on(async {
        let service = MorganMcp::new(store)
            .serve(rmcp::transport::stdio())
            .await?;
        service.waiting().await?;
        anyhow::Ok(())
    })
}
