//! The approval request tools: an agent (or its hook, through `morgan request park`) parks the exact
//! payload of a write outside Morgan; a runner lists what the person approved, claims it, executes it
//! and says how it went. Approving and rejecting are the person's, in the app: no tool does it.

use morgan_core::{Core, Ctx, Outcome, Park, RequestFilter};
use morgan_protocol::RequestState;
use rmcp::model::{JsonObject, Tool, ToolAnnotations};
use serde_json::{Value, json};

use crate::tools::{ToolError, schema, text};

const SECOND: i64 = 1000;

fn request_arg() -> Value {
    json!({"type": "string", "description": "morgan://request/<id>"})
}

fn runner_arg() -> Value {
    json!({"type": "string", "description": "o nome do runner, o mesmo em claim e em done/fail"})
}

pub fn tools() -> Vec<Tool> {
    vec![
        Tool::new(
            "request_park",
            "Estaciona um pedido de aprovação: o payload exato de uma escrita fora do Morgan (comentar \
             num ticket, reprocessar uma fila) para a pessoa aprovar. Não executa nada. O pedido fica \
             Parked na thread até a pessoa aprovar ou rejeitar; depois um runner executa o que foi \
             aprovado. A rejeição, o prazo vencido e o resultado viram mensagens na thread.",
            schema(json!({
                "type": "object",
                "properties": {
                    "thread": {"type": "string", "description": "morgan://thread/<id> onde o resultado vira mensagem"},
                    "kind": {"type": "string", "description": "o que faz, ex. jira.comment"},
                    "target": {"type": "string", "description": "em que age, ex. jira:SUP-123"},
                    "summary": {"type": "string", "description": "uma linha para a pessoa"},
                    "payload": {"description": "o JSON exato que o runner vai executar"},
                    "ttl_seconds": {"type": "number", "description": "prazo para decidir; 24 h por padrão"}
                },
                "required": ["thread", "kind", "target", "payload"]
            })),
        ),
        Tool::new(
            "request_list",
            "Lista os pedidos de aprovação, do mais antigo para o mais novo, por estado (parked, \
             approved, rejected, expired, claimed, executed, failed), por tipo (jira.* aceita um \
             curinga no fim) ou por thread.",
            schema(json!({
                "type": "object",
                "properties": {
                    "state": {"type": "string", "enum": ["parked", "approved", "rejected", "expired", "claimed", "executed", "failed"]},
                    "kind": {"type": "string"},
                    "thread": {"type": "string"}
                }
            })),
        )
        .with_annotations(ToolAnnotations::new().read_only(true)),
        Tool::new(
            "request_claim",
            "Reserva um pedido aprovado para executar: nenhum outro runner o pega até o lease acabar \
             (5 min por padrão). Devolve o payload e o hash: confira o hash antes de executar.",
            schema(json!({
                "type": "object",
                "properties": {
                    "request": request_arg(),
                    "runner": runner_arg(),
                    "lease_seconds": {"type": "number"}
                },
                "required": ["request", "runner"]
            })),
        ),
        Tool::new(
            "request_done",
            "Diz que o pedido reservado foi executado, com o resultado (ex. o id do comentário). Vira \
             mensagem na thread e acorda o agente.",
            schema(json!({
                "type": "object",
                "properties": {"request": request_arg(), "runner": runner_arg(), "result": {"type": "string"}},
                "required": ["request", "runner", "result"]
            })),
        ),
        Tool::new(
            "request_fail",
            "Diz que o pedido reservado falhou, com o erro. Vira mensagem na thread e acorda o agente.",
            schema(json!({
                "type": "object",
                "properties": {"request": request_arg(), "runner": runner_arg(), "error": {"type": "string"}},
                "required": ["request", "runner", "error"]
            })),
        ),
    ]
}

/// Runs a request tool, or `None` for any other tool.
pub fn call(
    core: &mut Core,
    ctx: &Ctx,
    name: &str,
    arguments: &JsonObject,
) -> Option<Result<Value, ToolError>> {
    let result = match name {
        "request_park" => park(core, ctx, arguments),
        "request_list" => list(core, ctx, arguments),
        "request_claim" => claim(core, ctx, arguments),
        "request_done" => finish(core, ctx, arguments, Outcome::Done),
        "request_fail" => finish(core, ctx, arguments, Outcome::Failed),
        _ => return None,
    };
    Some(result)
}

fn optional<'a>(arguments: &'a JsonObject, name: &str) -> Option<&'a str> {
    arguments.get(name).and_then(Value::as_str)
}

fn seconds(arguments: &JsonObject, name: &str) -> Option<i64> {
    arguments
        .get(name)
        .and_then(Value::as_f64)
        .map(|secs| (secs * SECOND as f64) as i64)
}

fn park(core: &mut Core, ctx: &Ctx, arguments: &JsonObject) -> Result<Value, ToolError> {
    let park = Park {
        thread: text(arguments, "thread")?.to_owned(),
        kind: text(arguments, "kind")?.to_owned(),
        target: text(arguments, "target")?.to_owned(),
        summary: optional(arguments, "summary").map(str::to_owned),
        payload: arguments.get("payload").cloned().unwrap_or(Value::Null),
        ttl: seconds(arguments, "ttl_seconds"),
    };
    Ok(json!(core.park_request(ctx, park)?.value))
}

fn list(core: &mut Core, ctx: &Ctx, arguments: &JsonObject) -> Result<Value, ToolError> {
    core.expire_requests(ctx)?;
    let state = match optional(arguments, "state") {
        Some(state) => Some(
            RequestState::parse(state)
                .ok_or_else(|| ToolError::Failed(format!("estado desconhecido: {state}")))?,
        ),
        None => None,
    };
    let filter = RequestFilter {
        state,
        kind: optional(arguments, "kind").map(str::to_owned),
        thread: optional(arguments, "thread").map(str::to_owned),
    };
    Ok(json!(core.list_requests(ctx, &filter)?))
}

fn claim(core: &mut Core, ctx: &Ctx, arguments: &JsonObject) -> Result<Value, ToolError> {
    core.expire_requests(ctx)?;
    let request = text(arguments, "request")?;
    let runner = text(arguments, "runner")?;
    let lease = seconds(arguments, "lease_seconds");
    Ok(json!(
        core.claim_request(ctx, request, runner, lease)?.value
    ))
}

fn finish(
    core: &mut Core,
    ctx: &Ctx,
    arguments: &JsonObject,
    outcome: fn(String) -> Outcome,
) -> Result<Value, ToolError> {
    let said = optional(arguments, "result")
        .or_else(|| optional(arguments, "error"))
        .unwrap_or_default();
    let request = text(arguments, "request")?;
    let runner = text(arguments, "runner")?;
    Ok(json!(
        core.finish_request(ctx, request, runner, outcome(said.to_owned()))?
            .value
    ))
}
