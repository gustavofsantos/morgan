//! The shared tool registry as an agent's tools: the same board and doc tools `morgan mcp`
//! serves, called with the session as the actor.
//!
//! The executor owns its own [`Store`] connection (SQLite in WAL mode, like `morgan mcp`), so a
//! run never waits on the app's lock. Its writes land in `doc_changes` and the app picks them up
//! by polling, exactly as it does for MCP writes.

use std::sync::{Arc, Mutex};

use futures_util::future::BoxFuture;
use morgan_core::Store;
use morgan_tools::{AGENT_TOOLS, Actor, Caller, Registry, ToolError};
use serde_json::Value;

use crate::agent::{ToolCall, ToolDefinition, ToolExecutor, ToolOutcome};
use crate::run::TOOL_PANICKED;

/// Tools from the registry for one session's runs.
pub struct RegistryTools {
    registry: Arc<Registry>,
    caller: Caller,
    store: Arc<Mutex<Store>>,
    definitions: Vec<ToolDefinition>,
}

impl RegistryTools {
    /// The default agent tool set ([`AGENT_TOOLS`]) over `store`, attributing edits to `actor`.
    pub fn new(store: Store, actor: Actor) -> Self {
        Self::with_allowlist(store, actor, AGENT_TOOLS.iter().copied())
    }

    /// Only the named tools. A name the registry lacks is ignored.
    pub fn with_allowlist<'a>(
        store: Store,
        actor: Actor,
        allowed: impl IntoIterator<Item = &'a str>,
    ) -> Self {
        let registry = Registry::standard();
        let caller = Caller::new(actor).allow(allowed);
        let mut definitions: Vec<ToolDefinition> = registry
            .tools(&caller)
            .map(|tool| ToolDefinition {
                name: tool.name().to_owned(),
                description: tool.description().to_owned(),
                input_schema: Value::Object((**tool.input_schema()).clone()),
            })
            .collect();
        definitions.sort_by(|a, b| a.name.cmp(&b.name));
        Self {
            registry: Arc::new(registry),
            caller,
            store: Arc::new(Mutex::new(store)),
            definitions,
        }
    }
}

impl ToolExecutor for RegistryTools {
    fn definitions(&self) -> &[ToolDefinition] {
        &self.definitions
    }

    /// Runs the call off the async workers: the store is blocking SQLite. A run that is stopped
    /// while a write is in flight lets that write finish (it is one atomic change); the loop then
    /// records the call as interrupted, and the model re-reads before retrying.
    fn execute<'a>(&'a mut self, call: &'a ToolCall) -> BoxFuture<'a, ToolOutcome> {
        let registry = Arc::clone(&self.registry);
        let caller = self.caller.clone();
        let store = Arc::clone(&self.store);
        let name = call.name.clone();
        let arguments = call.arguments.clone();
        let tool = call.name.clone();
        Box::pin(async move {
            let joined = tokio::task::spawn_blocking(move || {
                let mut store = store
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner());
                registry.call(&mut store, &caller, &name, arguments)
            })
            .await;
            match joined {
                Ok(Ok(value)) => ToolOutcome::Success(value),
                // Whatever the registry refuses becomes a result the model can read and act on.
                Ok(Err(error)) => ToolOutcome::Error(explain(&tool, &error)),
                Err(_) => ToolOutcome::Error(TOOL_PANICKED.into()),
            }
        })
    }
}

/// What the model reads when a call fails. A refused request already says why; arguments that do
/// not fit the schema only carry the parser's complaint, so name the tool and point at the schema.
fn explain(tool: &str, error: &ToolError) -> String {
    match error {
        ToolError::InvalidArguments(message) => {
            format!("{tool}: {message}. The arguments must match the tool's input schema.")
        }
        other => other.to_string(),
    }
}
