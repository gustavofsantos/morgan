//! Small [`ToolExecutor`]s: none at all, and a set built from closures. The shared registry
//! (`morgan mcp` and in-app agents) implements [`ToolExecutor`] itself; these are for sessions with
//! no tools yet, the dev fake model and tests.

use futures_util::future::BoxFuture;
use serde_json::Value;

use crate::agent::{ToolCall, ToolDefinition, ToolExecutor, ToolOutcome};

/// A session with no tools: the model is offered none, and a call it makes anyway is answered
/// by the loop as unavailable.
pub struct NoTools;

impl ToolExecutor for NoTools {
    fn definitions(&self) -> &[ToolDefinition] {
        &[]
    }

    fn execute<'a>(&'a mut self, _: &'a ToolCall) -> BoxFuture<'a, ToolOutcome> {
        Box::pin(async { ToolOutcome::Error(crate::run::UNAVAILABLE.into()) })
    }
}

type Handler = Box<dyn FnMut(Value) -> BoxFuture<'static, ToolOutcome> + Send>;

/// Tools built from closures, each taking the call's arguments.
///
/// ```ignore
/// let tools = ToolSet::new().with(
///     ToolDefinition { name: "echo".into(), description: "..".into(), input_schema: json!({"type": "object"}) },
///     |arguments| Box::pin(async move { ToolOutcome::Success(arguments) }),
/// );
/// ```
#[derive(Default)]
pub struct ToolSet {
    definitions: Vec<ToolDefinition>,
    handlers: Vec<Handler>,
}

impl ToolSet {
    pub fn new() -> Self {
        Self::default()
    }

    /// Adds a tool. A later tool with the same name replaces the earlier one.
    pub fn with(
        mut self,
        definition: ToolDefinition,
        handler: impl FnMut(Value) -> BoxFuture<'static, ToolOutcome> + Send + 'static,
    ) -> Self {
        let handler: Handler = Box::new(handler);
        match self
            .definitions
            .iter()
            .position(|tool| tool.name == definition.name)
        {
            Some(index) => {
                self.definitions[index] = definition;
                self.handlers[index] = handler;
            }
            None => {
                self.definitions.push(definition);
                self.handlers.push(handler);
            }
        }
        self
    }
}

impl ToolExecutor for ToolSet {
    fn definitions(&self) -> &[ToolDefinition] {
        &self.definitions
    }

    fn execute<'a>(&'a mut self, call: &'a ToolCall) -> BoxFuture<'a, ToolOutcome> {
        match self
            .definitions
            .iter()
            .position(|tool| tool.name == call.name)
        {
            Some(index) => (self.handlers[index])(call.arguments.clone()),
            None => Box::pin(async { ToolOutcome::Error(crate::run::UNAVAILABLE.into()) }),
        }
    }
}
