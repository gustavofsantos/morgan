//! The tool registry: one list of named, typed capabilities over the core, for every caller.
//!
//! A [`Tool`] is a name, a description, a JSON schema for its input and output, and a handler
//! over a [`Store`]. The registry holds no store and no transport: `morgan mcp` and the in-app
//! agent loop each lock their own store and call [`Registry::call`] with a [`Caller`] that says
//! who is acting and which tools that caller may use.

use std::collections::HashSet;
use std::sync::Arc;

use morgan_core::attribution::{self, Attribution};
use morgan_core::{Error, Store};
use rmcp::handler::server::common::{schema_for_empty_input, schema_for_input, schema_for_output};
use rmcp::schemars::JsonSchema;
use serde::{Serialize, de::DeserializeOwned};
use serde_json::{Map, Value};

/// The tools an in-app agent gets by default: reading and editing boards, nodes, post-its,
/// connections and documents, and finding items. Every write is a reversible board or document
/// edit. Left out on purpose: `settings.*` (the person's configuration), `health`, and tags;
/// `session.*` and anything about credentials are never registered here at all.
pub const AGENT_TOOLS: &[&str] = &[
    "board.read",
    "board.history",
    "board.restore",
    "boards.list",
    "boards.create",
    "boards.rename",
    "boards.pin",
    "boards.archive",
    "boards.unarchive",
    "boards.duplicate",
    "node.create",
    "node.move",
    "postit.create",
    "postit.promote",
    "connection.create",
    "board.items.create",
    "board.items.update",
    "board.items.archive",
    "doc.read",
    "doc.patch",
    "doc.comment",
    "doc.reply",
    "doc.resolve",
    "doc.presence",
    "doc.set_presence",
    "todo.read",
    "todo.add",
    "todo.update",
    "todo.create",
    "knowledge.search",
    "blob.read",
];

/// A JSON Schema object, shared by every listing of the tool.
pub type Schema = Arc<Map<String, Value>>;

/// The change message of `morgan mcp` writes; `attribution` owns the format.
pub use morgan_core::attribution::MCP_MESSAGE;

/// Who is calling a tool, for attribution: the author name on edits that record one.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Actor {
    name: String,
    attribution: Option<Attribution>,
}

impl Actor {
    /// An actor whose writes are not attributed (they keep the replica's own actor id).
    pub fn new(name: impl Into<String>) -> Self {
        Self {
            name: name.into(),
            attribution: None,
        }
    }

    /// An in-app agent session's turn. Its edits use the session's actor id and carry
    /// `session:<id> turn:<n>` as the change message, and the turn's heads are recorded.
    pub fn session_turn(name: impl Into<String>, session_id: &str, turn: i64) -> Self {
        let name = name.into();
        Self {
            name: name.clone(),
            attribution: Some(
                Attribution::session_turn(session_id, turn).with_writer(name.clone()),
            ),
        }
    }

    /// Claude Code through `morgan mcp`: its own actor id per process, so its edits are told
    /// apart from a person's and from in-app sessions'.
    pub fn claude_code() -> Self {
        Self {
            name: Self::agent().name,
            attribution: Some(Attribution::process(MCP_MESSAGE)),
        }
    }

    /// What the store should attribute this actor's writes to, if anything.
    pub fn attribution(&self) -> Option<&Attribution> {
        self.attribution.as_ref()
    }

    /// The default agent identity, used when nobody says otherwise.
    pub fn agent() -> Self {
        Self::new("Agent")
    }

    pub fn name(&self) -> &str {
        &self.name
    }
}

/// A call's origin and permissions: the actor and, optionally, the only tools it may use.
#[derive(Clone, Debug)]
pub struct Caller {
    actor: Actor,
    allowed: Option<HashSet<String>>,
}

impl Caller {
    /// A caller that may use every tool.
    pub fn new(actor: Actor) -> Self {
        Self {
            actor,
            allowed: None,
        }
    }

    /// Limits the caller to these tool names. Unknown names are ignored.
    pub fn allow<I, S>(mut self, names: I) -> Self
    where
        I: IntoIterator<Item = S>,
        S: Into<String>,
    {
        self.allowed = Some(names.into_iter().map(Into::into).collect());
        self
    }

    pub fn actor(&self) -> &Actor {
        &self.actor
    }

    pub fn permits(&self, tool: &str) -> bool {
        self.allowed
            .as_ref()
            .is_none_or(|allowed| allowed.contains(tool))
    }
}

/// What a handler works with: the open store and the actor behind the call.
pub struct ToolContext<'a> {
    pub store: &'a mut Store,
    pub actor: &'a Actor,
}

/// Why a call failed. `InvalidArguments` and `InvalidParams` are the caller's to fix; `Internal`
/// is not.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ToolError {
    /// The registry has no tool with this name, or the caller may not use it.
    Unknown(String),
    /// The arguments do not match the tool's input schema. A model can read this and retry.
    InvalidArguments(String),
    /// The arguments fit the schema but the request is refused (a missing board, a bad tag).
    InvalidParams(String),
    Internal(String),
}

impl ToolError {
    pub fn invalid(message: impl Into<String>) -> Self {
        Self::InvalidParams(message.into())
    }

    pub fn message(&self) -> &str {
        match self {
            Self::Unknown(message)
            | Self::InvalidArguments(message)
            | Self::InvalidParams(message)
            | Self::Internal(message) => message,
        }
    }

    /// `ok`-style label for traces.
    fn outcome(&self) -> &'static str {
        match self {
            Self::Unknown(_) | Self::InvalidArguments(_) | Self::InvalidParams(_) => {
                "invalid_params"
            }
            Self::Internal(_) => "internal_error",
        }
    }
}

impl std::fmt::Display for ToolError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(self.message())
    }
}

impl std::error::Error for ToolError {}

impl From<Error> for ToolError {
    fn from(error: Error) -> Self {
        match error {
            Error::InvalidBoardEdit(_)
            | Error::InvalidTag(_)
            | Error::DocMissing(_)
            | Error::InvalidBlob(_)
            | Error::BlobMissing(_) => Self::InvalidParams(error.to_string()),
            Error::InvalidItem { .. } => Self::InvalidParams(format!(
                "{error}; nothing was written (see the tool's input schema for each item type)"
            )),
            _ => Self::Internal(error.to_string()),
        }
    }
}

type Handler = Box<dyn Fn(&mut ToolContext<'_>, Value) -> Result<Value, ToolError> + Send + Sync>;

/// One capability: what a client lists, and what runs when it is called.
pub struct Tool {
    name: &'static str,
    description: &'static str,
    input_schema: Schema,
    output_schema: Schema,
    handler: Handler,
}

impl Tool {
    /// A tool taking arguments `A` and returning `O`. Both schemas come from the types.
    pub fn new<A, O>(
        name: &'static str,
        description: &'static str,
        handler: fn(&mut ToolContext<'_>, A) -> Result<O, ToolError>,
    ) -> Self
    where
        A: DeserializeOwned + JsonSchema + 'static,
        O: Serialize + JsonSchema + 'static,
    {
        let input_schema = schema_for_input::<A>()
            .unwrap_or_else(|error| panic!("input schema of `{name}`: {error}"));
        Self::build(name, description, input_schema, handler)
    }

    /// A tool that takes no arguments.
    pub fn without_args<O>(
        name: &'static str,
        description: &'static str,
        handler: fn(&mut ToolContext<'_>) -> Result<O, ToolError>,
    ) -> Self
    where
        O: Serialize + JsonSchema + 'static,
    {
        Self {
            name,
            description,
            input_schema: schema_for_empty_input(),
            output_schema: schema_for_output::<O>(),
            handler: Box::new(move |context, _| to_value(handler(context)?)),
        }
    }

    fn build<A, O>(
        name: &'static str,
        description: &'static str,
        input_schema: Schema,
        handler: fn(&mut ToolContext<'_>, A) -> Result<O, ToolError>,
    ) -> Self
    where
        A: DeserializeOwned + 'static,
        O: Serialize + JsonSchema + 'static,
    {
        Self {
            name,
            description,
            input_schema,
            output_schema: schema_for_output::<O>(),
            handler: Box::new(move |context, arguments| {
                let arguments = serde_json::from_value(arguments).map_err(|error| {
                    ToolError::InvalidArguments(format!(
                        "failed to deserialize parameters: {error}"
                    ))
                })?;
                to_value(handler(context, arguments)?)
            }),
        }
    }

    pub fn name(&self) -> &'static str {
        self.name
    }

    pub fn description(&self) -> &'static str {
        self.description
    }

    pub fn input_schema(&self) -> &Schema {
        &self.input_schema
    }

    pub fn output_schema(&self) -> &Schema {
        &self.output_schema
    }
}

fn to_value<O: Serialize>(output: O) -> Result<Value, ToolError> {
    serde_json::to_value(output)
        .map_err(|error| ToolError::Internal(format!("failed to serialize result: {error}")))
}

/// The set of tools. Build it once with [`Registry::standard`]; adding a tool there reaches
/// every caller.
pub struct Registry {
    tools: Vec<Tool>,
}

impl Registry {
    pub fn new(tools: Vec<Tool>) -> Self {
        Self { tools }
    }

    /// Every Morgan tool.
    pub fn standard() -> Self {
        let mut tools = Vec::new();
        crate::health::register(&mut tools);
        crate::doc::register(&mut tools);
        crate::todo::register(&mut tools);
        crate::blobs::register(&mut tools);
        crate::board::register(&mut tools);
        crate::board_history::register(&mut tools);
        crate::board_items::register(&mut tools);
        crate::boards::register(&mut tools);
        crate::session::register(&mut tools);
        crate::settings::register(&mut tools);
        crate::tags::register(&mut tools);
        crate::knowledge::register(&mut tools);
        Self::new(tools)
    }

    /// The tools this caller may use, in registration order.
    pub fn tools<'a>(&'a self, caller: &'a Caller) -> impl Iterator<Item = &'a Tool> + 'a {
        self.tools.iter().filter(|tool| caller.permits(tool.name))
    }

    /// One permitted tool by name.
    pub fn tool(&self, caller: &Caller, name: &str) -> Option<&Tool> {
        self.tools
            .iter()
            .find(|tool| tool.name == name && caller.permits(tool.name))
    }

    /// Runs a tool against the store. One `mcp.tool_call` span per call: tool name, duration
    /// and outcome (`ok`, `invalid_params`, `internal_error`).
    pub fn call(
        &self,
        store: &mut Store,
        caller: &Caller,
        name: &str,
        arguments: Value,
    ) -> Result<Value, ToolError> {
        let tool = self
            .tool(caller, name)
            .ok_or_else(|| ToolError::Unknown("tool not found".into()))?;
        let span = tracing::info_span!(
            "mcp.tool_call",
            tool = tool.name,
            outcome = tracing::field::Empty
        );
        let result = span.in_scope(|| {
            let arguments = match arguments {
                Value::Null => Value::Object(Map::new()),
                other => other,
            };
            let mut context = ToolContext {
                store,
                actor: caller.actor(),
            };
            attribution::with_attribution(caller.actor().attribution().cloned(), || {
                (tool.handler)(&mut context, arguments)
            })
        });
        span.record(
            "outcome",
            result.as_ref().map_or_else(ToolError::outcome, |_| "ok"),
        );
        result
    }
}
