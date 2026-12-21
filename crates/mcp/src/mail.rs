//! The mailbox tools: an agent finds the mailboxes of the agents Morgan runs and writes to them.
//! A message wakes the mailbox's agent, which answers in the thread. `morgan send` and
//! `morgan threads` call these same tools, so a program and an agent see one API.

use morgan_core::{Core, Ctx, Post};
use morgan_protocol::{Kind, ThreadSummary};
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
            "mailbox_threads",
            "Lista as threads de uma mailbox, da mensagem mais recente para a mais antiga. Com \
             needs_you, só as abertas cuja última palavra não é da pessoa; com key, só a thread \
             dessa chave externa (ex.: jira:SUP-123).",
            schema(json!({
                "type": "object",
                "properties": {
                    "mailbox": {"type": "string", "description": "#nome, nome, ou morgan://agent/<id>"},
                    "needs_you": {"type": "boolean"},
                    "key": {"type": "string", "description": "a chave externa da thread"}
                },
                "required": ["mailbox"]
            })),
        )
        .with_annotations(ToolAnnotations::new().read_only(true)),
        Tool::new(
            "mailbox_send",
            "Escreve na mailbox de um agente que o Morgan roda. Com thread, responde nela; com key \
             (uma chave externa, como jira:SUP-123), escreve na thread dessa chave, ou abre uma com \
             subject; sem as duas, abre uma thread nova com subject. Com once, mandar de novo o \
             mesmo id não posta outra vez (duplicate: true). O agente acorda e responde na thread; \
             leia a resposta com read em morgan://thread/<id>. Não precisa de token.",
            schema(json!({
                "type": "object",
                "properties": {
                    "mailbox": {"type": "string", "description": "#nome, nome, ou morgan://agent/<id>"},
                    "thread": {"type": "string", "description": "morgan://thread/<id>, para responder numa thread"},
                    "key": {"type": "string", "description": "a chave externa da thread, ex. jira:SUP-123"},
                    "subject": {"type": "string", "description": "o assunto, usado só ao abrir a thread"},
                    "body": {"type": "string", "description": "Markdown, até 20000 caracteres"},
                    "once": {"type": "string", "description": "o id desta mensagem: repetir não posta de novo"}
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
        "mailbox_threads" => Some(threads(core, ctx, arguments)),
        "mailbox_send" => Some(send(core, ctx, arguments)),
        _ => None,
    }
}

fn optional<'a>(arguments: &'a JsonObject, name: &str) -> Option<&'a str> {
    arguments.get(name).and_then(Value::as_str)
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

fn threads(core: &mut Core, ctx: &Ctx, arguments: &JsonObject) -> Result<Value, ToolError> {
    let mailbox = text(arguments, "mailbox")?;
    let needs_you = arguments.get("needs_you").and_then(Value::as_bool) == Some(true);
    let key = optional(arguments, "key");
    let found: Vec<ThreadSummary> = core
        .list_threads(ctx, Some(mailbox))?
        .into_iter()
        .filter(|summary| !needs_you || summary.needs_you)
        .filter(|summary| key.is_none_or(|key| summary.thread.key.as_deref() == Some(key)))
        .collect();
    Ok(json!(found))
}

fn send(core: &mut Core, ctx: &Ctx, arguments: &JsonObject) -> Result<Value, ToolError> {
    let owned = |name: &str| optional(arguments, name).map(str::to_owned);
    let post = Post {
        agent: text(arguments, "mailbox")?.to_owned(),
        thread: optional(arguments, "thread")
            .map(|t| id_in(t, Kind::Thread))
            .transpose()?,
        subject: owned("subject"),
        body: text(arguments, "body")?.to_owned(),
        key: owned("key"),
        once: owned("once"),
    };
    Ok(json!(core.send_mail(ctx, post)?))
}
