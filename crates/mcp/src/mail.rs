//! The mailbox tools: an agent finds the mailboxes of the agents Morgan runs and writes to them.
//! A message wakes the mailbox's agent, which answers in the thread.

use morgan_core::{Core, Ctx};
use morgan_protocol::{Command, Kind};
use rmcp::model::{JsonObject, Tool, ToolAnnotations};
use serde_json::{Value, json};

use crate::tools::{ToolError, id_in, schema, text};

pub fn tools() -> Vec<Tool> {
    vec![
        Tool::new(
            "mailboxes_list",
            "Lista as mailboxes: os agentes que o Morgan roda, cada um com sua mailbox (#nome), e \
             as threads de cada uma, da mensagem mais recente para a mais antiga.",
            schema(json!({"type": "object", "properties": {}})),
        )
        .with_annotations(ToolAnnotations::new().read_only(true)),
        Tool::new(
            "mailbox_send",
            "Escreve na mailbox de um agente que o Morgan roda. Sem thread, abre uma thread nova \
             com subject. O agente acorda e responde na thread; leia a resposta com read em \
             morgan://thread/<id>. Não precisa de token.",
            schema(json!({
                "type": "object",
                "properties": {
                    "mailbox": {"type": "string", "description": "#nome, ou morgan://agent/<id>"},
                    "thread": {"type": "string", "description": "morgan://thread/<id>, para responder numa thread"},
                    "subject": {"type": "string", "description": "o assunto de uma thread nova"},
                    "body": {"type": "string", "description": "Markdown, até 20000 caracteres"}
                },
                "required": ["mailbox", "body"]
            })),
        ),
    ]
}

/// Runs a mailbox tool, or `None` for any other tool.
pub fn call(
    core: &mut Core,
    ctx: &Ctx,
    name: &str,
    arguments: &JsonObject,
) -> Option<Result<Value, ToolError>> {
    match name {
        "mailboxes_list" => Some(list(core, ctx)),
        "mailbox_send" => Some(send(arguments).and_then(|command| Ok(core.execute(ctx, command)?))),
        _ => None,
    }
}

/// The mailboxes, without the agents' settings, and their threads.
fn list(core: &mut Core, ctx: &Ctx) -> Result<Value, ToolError> {
    let mailboxes: Vec<Value> = core
        .list_agents(ctx)?
        .into_iter()
        .map(|agent| json!({"mailbox": format!("#{}", agent.mailbox), "agent": agent.name, "address": agent.address}))
        .collect();
    let threads = core.list_threads(ctx, None)?;
    Ok(json!({"mailboxes": mailboxes, "threads": threads}))
}

fn send(arguments: &JsonObject) -> Result<Command, ToolError> {
    let optional = |name: &str| arguments.get(name).and_then(Value::as_str);
    Ok(Command::PostMessage {
        agent: text(arguments, "mailbox")?.to_owned(),
        thread: optional("thread")
            .map(|t| id_in(t, Kind::Thread))
            .transpose()?,
        subject: optional("subject").map(str::to_owned),
        body: text(arguments, "body")?.to_owned(),
    })
}
