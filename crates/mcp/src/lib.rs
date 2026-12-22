//! Morgan's MCP server. It runs inside the daemon, one per `mcp` connection; the client's
//! `clientInfo.name` becomes the author of the changes it makes.

mod addenda;
mod comments;
mod diagrams;
mod mail;
mod place;
mod requests;
mod resources;
mod task_list;
mod tasks;
mod tokens;
mod tools;

use std::sync::{Arc, Mutex};

use morgan_core::{Core, Ctx};
use rmcp::model::{
    CallToolRequestParams, CallToolResponse, CallToolResult, ContentBlock, Implementation,
    ListResourceTemplatesResult, ListResourcesResult, ListToolsResult, PaginatedRequestParams,
    ReadResourceRequestParams, ReadResourceResponse, ServerCapabilities, ServerConfig,
};
use rmcp::service::RequestContext;
use rmcp::{ErrorData, RoleServer, ServerHandler, ServiceExt};
use tokio::io::{AsyncRead, AsyncWrite};

pub type SharedCore = Arc<Mutex<Core>>;

/// The name an agent writes under when its client sends none.
pub const UNNAMED_AGENT: &str = "Agente";

const INSTRUCTIONS: &str = "Morgan keeps the person's boards of notes. Every item has an address morgan://<kind>/<id>; read an address with the read tool. Each write of yours shows in the app under your client's name and the person can undo it. To write on a board, ask for a token with token_acquire, pass the token on every write and give it back with token_release when done; what you do with one token shows to the person as one piece of work. Other agents may work on the same board: the token holds the notes you ask for, create or change, and a note held by another agent is refused until it finishes. A note's text is Markdown: lists, bold, code, tables and ```mermaid and ```math blocks (LaTeX only inside a ```math block). The first line works as the title. HTML is not drawn. Use diagram_* when the parts need to be notes; use ```mermaid when the drawing is the point. Notes are short: to keep on a note something that arrived later, such as a branch or a PR, use note_add_addendum: the addendum does not change the text or hold the note. A taskboard has tasks, not notes: each task (morgan://task/<id>, shown by a key such as SUM-14) has a title, a Markdown description, a status, a priority and an assignee (the person or an agent). List with task_list, change with task_update and move between statuses with task_move. Comment on a task with task_comment: comments show on its page and wake nobody. When the person gives an agent a task, it arrives in that agent's mailbox: move the task as you work and reply in the thread. To write outside Morgan (a comment on a ticket), do not write: park the exact payload with request_park; the person approves and a runner executes it, and the result arrives as a message in the thread.";

/// The MCP server of one connection.
pub struct MorganMcp {
    core: SharedCore,
    connection: String,
}

impl MorganMcp {
    pub fn new(core: SharedCore, connection: impl Into<String>) -> Self {
        Self {
            core,
            connection: connection.into(),
        }
    }

    /// Serves MCP on a byte stream until the client leaves.
    pub async fn serve<R, W>(self, read: R, write: W) -> std::io::Result<()>
    where
        R: AsyncRead + Send + Unpin + 'static,
        W: AsyncWrite + Send + Unpin + 'static,
    {
        let core = self.core.clone();
        let connection = self.connection.clone();
        let served = async {
            let running = ServiceExt::serve(self, (read, write))
                .await
                .map_err(|error| std::io::Error::other(error.to_string()))?;
            running.waiting().await.map_err(std::io::Error::other)?;
            Ok(())
        }
        .await;
        // The agent left: its tokens end with it.
        if let Ok(mut core) = core.lock() {
            core.release_connection(&connection);
        }
        served
    }

    fn ctx(&self, context: &RequestContext<RoleServer>) -> Ctx {
        let name = context
            .client_info()
            .map(|info| info.name)
            .filter(|name| !name.trim().is_empty())
            .unwrap_or_else(|| UNNAMED_AGENT.to_owned());
        Ctx::agent(name, self.connection.clone())
    }

    /// Runs `work` with the core locked; a failure becomes the tool's error text.
    fn with_core<T>(
        &self,
        work: impl FnOnce(&mut Core) -> Result<T, tools::ToolError>,
    ) -> Result<T, ErrorData> {
        let mut core = self
            .core
            .lock()
            .map_err(|_| ErrorData::internal_error("Morgan crashed", None))?;
        work(&mut core).map_err(|error| ErrorData::invalid_params(error.parts().1, None))
    }
}

impl ServerHandler for MorganMcp {
    fn get_info(&self) -> ServerConfig {
        let mut config = ServerConfig::new(
            ServerCapabilities::builder()
                .enable_tools()
                .enable_resources()
                .build(),
        )
        .with_instructions(INSTRUCTIONS);
        config.server_info = Implementation::new("morgan", morgan_protocol::VERSION);
        config
    }

    async fn list_tools(
        &self,
        _request: Option<PaginatedRequestParams>,
        _context: RequestContext<RoleServer>,
    ) -> Result<ListToolsResult, ErrorData> {
        Ok(ListToolsResult {
            tools: tools::all(),
            ..Default::default()
        })
    }

    async fn list_resources(
        &self,
        _request: Option<PaginatedRequestParams>,
        context: RequestContext<RoleServer>,
    ) -> Result<ListResourcesResult, ErrorData> {
        let ctx = self.ctx(&context);
        let resources = self.with_core(|core| resources::list(core, &ctx))?;
        Ok(ListResourcesResult::with_all_items(resources))
    }

    async fn list_resource_templates(
        &self,
        _request: Option<PaginatedRequestParams>,
        _context: RequestContext<RoleServer>,
    ) -> Result<ListResourceTemplatesResult, ErrorData> {
        Ok(ListResourceTemplatesResult::with_all_items(
            resources::templates(),
        ))
    }

    async fn read_resource(
        &self,
        request: ReadResourceRequestParams,
        context: RequestContext<RoleServer>,
    ) -> Result<ReadResourceResponse, ErrorData> {
        let ctx = self.ctx(&context);
        let result = self.with_core(|core| resources::read(core, &ctx, &request.uri))?;
        Ok(result.into())
    }

    async fn call_tool(
        &self,
        request: CallToolRequestParams,
        context: RequestContext<RoleServer>,
    ) -> Result<CallToolResponse, ErrorData> {
        let ctx = self.ctx(&context);
        let arguments = request.arguments.unwrap_or_default();
        let outcome = {
            let mut core = self
                .core
                .lock()
                .map_err(|_| ErrorData::internal_error("Morgan crashed", None))?;
            tools::call(&mut core, &ctx, &request.name, &arguments)
        };
        let result = match outcome {
            Ok(value) => CallToolResult::success(vec![ContentBlock::text(pretty(&value))]),
            Err(tools::ToolError::Unknown(name)) => {
                return Err(ErrorData::invalid_params(
                    format!("ferramenta desconhecida: {name}"),
                    None,
                ));
            }
            Err(failed) => {
                let (code, message) = failed.parts();
                let mut result = CallToolResult::error(vec![ContentBlock::text(message)]);
                result.structured_content = Some(serde_json::json!({"error": code}));
                result
            }
        };
        Ok(result.into())
    }
}

fn pretty(value: &serde_json::Value) -> String {
    serde_json::to_string_pretty(value).unwrap_or_default()
}
