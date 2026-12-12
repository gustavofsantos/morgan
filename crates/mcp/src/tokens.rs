//! The tools that give out and take back write tokens.

use morgan_core::{Core, Ctx};
use morgan_protocol::Kind;
use rmcp::model::{JsonObject, Tool};
use serde_json::{Value, json};

use crate::tools::{ToolError, id_in, id_of, schema, text};

pub fn tools() -> Vec<Tool> {
    vec![
        Tool::new(
            "token_acquire",
            "Pede um token de escrita de um quadro. Toda ferramenta que muda o quadro, suas notas \
             ou linhas pede esse token. Vários agentes trabalham no mesmo quadro ao mesmo tempo: o \
             token segura notas, não o quadro. Ele segura as notas pedidas em notes, as que você \
             cria e as que você muda; enquanto estiver ativo, nenhum outro agente escreve nelas nem \
             em linhas ligadas a elas. Se outro agente segura uma nota pedida, nada é segurado e o \
             pedido é recusado. Pedir de novo o token do mesmo quadro devolve o mesmo token, \
             segurando também as novas notes. O token vence depois de 10 minutos sem uso; cada \
             escrita renova o prazo. Devolva o token com token_release quando terminar o trabalho.",
            schema(json!({
                "type": "object",
                "properties": {
                    "board": {"type": "string", "description": "morgan://board/<id>"},
                    "notes": {
                        "type": "array",
                        "items": {"type": "string"},
                        "description": "notas do quadro a segurar já, morgan://note/<id>"
                    }
                },
                "required": ["board"]
            })),
        ),
        Tool::new(
            "token_release",
            "Devolve um token de escrita ao terminar o trabalho, liberando as notas que ele segurava.",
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
    let notes = match arguments.get("notes") {
        None | Some(Value::Null) => Vec::new(),
        Some(Value::Array(notes)) => notes
            .iter()
            .map(|note| id_in(note.as_str().unwrap_or_default(), Kind::Note))
            .collect::<Result<_, _>>()?,
        Some(_) => {
            return Err(ToolError::Failed(
                "`notes` é uma lista de endereços de notas".into(),
            ));
        }
    };
    let token = core.acquire_token(ctx, &board, &notes)?;
    Ok(serde_json::to_value(token).unwrap_or_default())
}

fn release(core: &mut Core, ctx: &Ctx, arguments: &JsonObject) -> Result<Value, ToolError> {
    core.release_token(ctx, text(arguments, "token")?);
    Ok(json!({"released": true}))
}
