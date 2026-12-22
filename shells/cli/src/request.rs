//! `morgan request park | list | claim | done | fail`: the approval request tools of MCP
//! (`request_park`, `request_list`, …) for a runner and for the agent's hook.
//!
//! `park --hook claude` is the Claude Code gate's hook: it reads the tool call Claude Code is about
//! to make from standard input, parks it in the thread of the run (`$MORGAN_THREAD`) and answers
//! Claude Code with a denial that says where the request went. Outside a Morgan run it lets the call
//! through.

use serde_json::{Map, Value, json};

use crate::Env;
use crate::args::Args;
use crate::call::{Failure, Session};
use crate::mail::{DEFAULT_FROM, refuse_unknown, usage};

pub(crate) async fn run(args: &Args, env: &mut Env) -> Result<Value, Failure> {
    match args.word(0) {
        Some("park") if args.value("hook") == Some("claude") => hook(args, env).await,
        Some("park") => park(args, env).await,
        Some("list") => list(args, env).await,
        Some("claim") => claim(args, env).await,
        Some("done") => finish(args, env, "request_done", "result").await,
        Some("fail") => finish(args, env, "request_fail", "error").await,
        _ => Err(usage(
            "use: morgan request park | list | claim | done | fail",
        )),
    }
}

fn from(args: &Args) -> &str {
    args.value("from").unwrap_or(DEFAULT_FROM)
}

async fn session(args: &Args, env: &Env) -> Result<Session, Failure> {
    Session::open(&env.daemon, from(args)).await
}

async fn park(args: &Args, env: &mut Env) -> Result<Value, Failure> {
    const FLAGS: [&str; 8] = [
        "thread",
        "kind",
        "target",
        "summary",
        "payload",
        "payload-file",
        "ttl",
        "from",
    ];
    refuse_unknown(args, &FLAGS)?;
    let mut arguments = Map::new();
    for name in ["thread", "kind", "target"] {
        let value = args
            .value(name)
            .ok_or_else(|| usage(&format!("--{name} is missing")))?;
        arguments.insert(name.into(), json!(value));
    }
    if let Some(summary) = args.value("summary") {
        arguments.insert("summary".into(), json!(summary));
    }
    arguments.insert("payload".into(), payload(args, env)?);
    if let Some(ttl) = args.value("ttl") {
        arguments.insert("ttl_seconds".into(), json!(seconds(ttl)?));
    }
    session(args, env)
        .await?
        .tool("request_park", Value::Object(arguments))
        .await
}

fn payload(args: &Args, env: &mut Env) -> Result<Value, Failure> {
    let text = match (args.value("payload"), args.value("payload-file")) {
        (Some(text), None) => text.to_owned(),
        (None, Some("-")) => std::mem::take(&mut env.stdin),
        (None, Some(file)) => std::fs::read_to_string(file)
            .map_err(|error| usage(&format!("could not read {file}: {error}")))?,
        _ => return Err(usage("pass --payload or --payload-file, one of the two")),
    };
    serde_json::from_str(&text).map_err(|error| usage(&format!("the payload is not JSON: {error}")))
}

/// `30s`, `5m`, `24h`, `2d`, or a number of seconds.
pub fn seconds(text: &str) -> Result<u64, Failure> {
    let text = text.trim();
    let (number, unit) = match text.char_indices().last() {
        Some((at, unit)) if unit.is_ascii_alphabetic() => (&text[..at], unit),
        _ => (text, 's'),
    };
    let scale = match unit {
        's' => 1,
        'm' => 60,
        'h' => 60 * 60,
        'd' => 24 * 60 * 60,
        _ => 0,
    };
    match number.parse::<u64>() {
        Ok(count) if scale > 0 && count > 0 => Ok(count * scale),
        _ => Err(usage(&format!(
            "invalid duration: {text} (use 30s, 5m, 24h, 2d)"
        ))),
    }
}

async fn list(args: &Args, env: &Env) -> Result<Value, Failure> {
    refuse_unknown(args, &["state", "kind", "thread", "from"])?;
    let mut arguments = Map::new();
    for name in ["state", "kind", "thread"] {
        if let Some(value) = args.value(name) {
            arguments.insert(name.into(), json!(value));
        }
    }
    let requests = session(args, env)
        .await?
        .tool("request_list", Value::Object(arguments))
        .await?;
    Ok(json!({"requests": requests}))
}

fn request_id(args: &Args) -> Result<&str, Failure> {
    args.word(1)
        .ok_or_else(|| usage("name the request: morgan request claim morgan://request/<id>"))
}

/// Claims a request and checks that its payload still has the hash the person approved.
async fn claim(args: &Args, env: &Env) -> Result<Value, Failure> {
    refuse_unknown(args, &["runner", "lease", "from"])?;
    let mut arguments =
        json!({"request": request_id(args)?, "runner": args.value("runner").unwrap_or(from(args))});
    if let Some(lease) = args.value("lease") {
        arguments["lease_seconds"] = json!(seconds(lease)?);
    }
    let claimed = session(args, env)
        .await?
        .tool("request_claim", arguments)
        .await?;
    let hash = morgan_protocol::payload_hash(&claimed["payload"]);
    if claimed["hash"].as_str() != Some(hash.as_str()) {
        return Err(Failure::new(
            "hash_mismatch",
            "The payload does not have the approved hash: do not execute this request.",
        ));
    }
    Ok(claimed)
}

async fn finish(args: &Args, env: &Env, tool: &str, field: &str) -> Result<Value, Failure> {
    refuse_unknown(args, &["runner", field, "from"])?;
    let said = args
        .value(field)
        .ok_or_else(|| usage(&format!("--{field} is missing")))?;
    let arguments = json!({
        "request": request_id(args)?,
        "runner": args.value("runner").unwrap_or(from(args)),
        field: said,
    });
    session(args, env).await?.tool(tool, arguments).await
}

/// The Claude Code hook: parks the tool call and denies it, or lets it through outside a run.
async fn hook(args: &Args, env: &mut Env) -> Result<Value, Failure> {
    let Some(thread) = env.var("MORGAN_THREAD").filter(|thread| !thread.is_empty()) else {
        return Ok(json!({}));
    };
    let call: Value = serde_json::from_str(&env.stdin).unwrap_or(Value::Null);
    let tool = call["tool_name"].as_str().unwrap_or("tool").to_owned();
    let target = env
        .var("MORGAN_KEY")
        .filter(|key| !key.is_empty())
        .unwrap_or_else(|| tool.clone());
    let arguments = json!({
        "thread": thread,
        "kind": tool,
        "target": target,
        "summary": format!("{tool} on {target}"),
        "payload": {"tool": tool, "input": call["tool_input"]},
    });
    let name = env
        .var("MORGAN_AGENT")
        .unwrap_or_else(|| from(args).to_owned());
    let parked = match Session::open(&env.daemon, &name).await {
        Ok(mut session) => session.tool("request_park", arguments).await,
        Err(failure) => Err(failure),
    };
    let reason = match parked {
        Ok(request) => format!(
            "Parked for the person's approval as {}. Do not retry or work around it: stop here and say in \
             one line what you asked for. The result comes back as a new message in this thread.",
            request["address"].as_str().unwrap_or("a request")
        ),
        Err(failure) => format!(
            "Morgan could not park this write ({}). Do not do it: say in one line what you wanted to do.",
            failure.message
        ),
    };
    Ok(json!({
        "hookSpecificOutput": {
            "hookEventName": "PreToolUse",
            "permissionDecision": "deny",
            "permissionDecisionReason": reason
        }
    }))
}
