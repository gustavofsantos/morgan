//! The tools that give out and take back write tokens.

use morgan_core::{Core, Ctx};
use morgan_protocol::Kind;
use rmcp::model::{JsonObject, Tool};
use serde_json::{Value, json};

use crate::tools::{ToolError, id_of, schema, text};

pub fn tools() -> Vec<Tool> {
    vec![
        Tool::new(
            "token_acquire",
            "Pede um token de escrita de um quadro. Toda ferramenta que muda o quadro, suas notas \
             ou linhas pede esse token. Enquanto o token estiver ativo, nenhum outro agente escreve \
             no quadro. O token vence depois de 10 minutos sem uso; cada escrita renova o prazo. \
             Devolva o token com token_release quando terminar o trabalho.",
            schema(json!({
                "type": "object",
                "properties": {"board": {"type": "string", "description": "morgan://board/<id>"}},
                "required": ["board"]
            })),
        ),
        Tool::new(
            "token_release",
            "Devolve um token de escrita ao terminar o trabalho, liberando o quadro.",
            schema(json!({
                "type": "object",
                "properties": {"token": {"type": "string"}},
                "required": ["token"]
            })),
        ),
    ]
}

/// Runs a token tool, or gives `None` for any other tool.
pub fn call(
    core: &mut Core,
    ctx: &Ctx,
    name: &str,
    arguments: &JsonObject,
) -> Option<Result<Value, ToolError>> {
    match name {
        "token_acquire" => Some(acquire(core, ctx, arguments)),
        "token_release" => Some(release(core, ctx, arguments)),
        _ => None,
    }
}

fn acquire(core: &mut Core, ctx: &Ctx, arguments: &JsonObject) -> Result<Value, ToolError> {
    let board = id_of(arguments, "board", Kind::Board)?;
    let token = core.acquire_token(ctx, &board)?;
    Ok(serde_json::to_value(token).unwrap_or_default())
}

fn release(core: &mut Core, ctx: &Ctx, arguments: &JsonObject) -> Result<Value, ToolError> {
    core.release_token(ctx, text(arguments, "token")?);
    Ok(json!({"released": true}))
}
