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
            "Lists the mailboxes: the agents Morgan runs, each with its mailbox (#name), and the threads of each, from the newest message to the oldest.",
            schema(json!({"type": "object", "properties": {}})),
        )
        .with_annotations(ToolAnnotations::new().read_only(true)),
        Tool::new(
            "mailbox_threads",
            "Lists the threads of a mailbox, from the newest message to the oldest. With needs_you, only the open ones where the last word is not the person's; with key, only the thread of that external key (e.g. jira:SUP-123).",
            schema(json!({
                "type": "object",
                "properties": {
                    "mailbox": {"type": "string", "description": "#name, name, or morgan://agent/<id>"},
                    "needs_you": {"type": "boolean"},
                    "key": {"type": "string", "description": "the thread's external key"}
                },
                "required": ["mailbox"]
            })),
        )
        .with_annotations(ToolAnnotations::new().read_only(true)),
        Tool::new(
            "mailbox_send",
            "Writes to the mailbox of an agent Morgan runs. With thread, replies in it; with key (an external key, such as jira:SUP-123), writes in the thread of that key, or opens one with subject; with neither, opens a new thread with subject. With once, sending the same id again does not post twice (duplicate: true). The agent wakes up and replies in the thread; read the reply with read on morgan://thread/<id>. No token needed.",
            schema(json!({
                "type": "object",
                "properties": {
                    "mailbox": {"type": "string", "description": "#name, name, or morgan://agent/<id>"},
                    "thread": {"type": "string", "description": "morgan://thread/<id>, to reply in a thread"},
                    "key": {"type": "string", "description": "the thread's external key, e.g. jira:SUP-123"},
                    "subject": {"type": "string", "description": "the subject, only used when opening the thread"},
                    "body": {"type": "string", "description": "Markdown, up to 20000 characters"},
                    "once": {"type": "string", "description": "this message's id: repeating it does not post again"}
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
