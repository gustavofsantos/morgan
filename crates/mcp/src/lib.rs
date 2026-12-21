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

const INSTRUCTIONS: &str = "Morgan guarda quadros de notas da pessoa. Todo item tem um endereço \
morgan://<tipo>/<id>; leia um endereço com a ferramenta read. Cada escrita sua aparece no app com o \
nome do seu cliente e pode ser desfeita pela pessoa. Para escrever num quadro, peça um token com \
token_acquire, passe o token em cada escrita e devolva com token_release ao terminar; o que você fizer \
com um token aparece para a pessoa como um trabalho só. Outros agentes podem trabalhar no mesmo \
quadro: o token segura as notas que você pede, cria ou muda, e uma nota segurada por outro agente é \
recusada até ele terminar. O texto de uma nota é Markdown: listas, negrito, código, tabelas e blocos \
```mermaid e ```math (LaTeX só dentro do bloco ```math). A primeira linha funciona como título. HTML \
não aparece. Use diagram_* quando as partes precisam ser notas; use ```mermaid quando o desenho é o \
ponto. Notas são curtas: para guardar numa nota algo que chegou depois, como uma branch ou um PR, use \
note_add_addendum: o adendo não muda o texto nem segura a nota. Um taskboard tem tarefas, não notas: \
cada tarefa (morgan://task/<id>, mostrada por uma chave como SUM-14) tem título, descrição em \
Markdown, status, prioridade e quem a tem (a pessoa ou um agente). Liste com task_list, mude com \
task_update e mova entre status com task_move. Comente numa tarefa com task_comment: os comentários \
aparecem na página dela e não acordam ninguém. Quando a pessoa dá uma tarefa a um agente, ela chega \
na mailbox dele: mova a tarefa conforme trabalha e responda na thread. Para escrever fora do Morgan \
(um comentário num ticket), não escreva: estacione o payload exato com request_park; a pessoa aprova e \
um runner executa, e o resultado chega como mensagem na thread.";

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
            .map_err(|_| ErrorData::internal_error("o Morgan travou", None))?;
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
                .map_err(|_| ErrorData::internal_error("o Morgan travou", None))?;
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
