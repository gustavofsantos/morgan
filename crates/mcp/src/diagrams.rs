//! The diagram tools an agent sees: `diagram_read` to read a diagram, and `diagram_apply` to change
//! its members and typed connections with a batch read at a revision. The agent creates no types, and
//! moves, resizes and deletes no diagram.

use std::sync::Arc;

use morgan_core::{Core, Ctx};
use morgan_protocol::{DiagramOp, Kind};
use rmcp::model::{JsonObject, Tool, ToolAnnotations};
use serde_json::{Value, json};

use crate::tools::{ToolError, id_of, schema};

pub fn tools() -> Vec<Tool> {
    vec![
        Tool::new(
            "diagram_read",
            "Lê um diagrama: a revisão, o título, o propósito, os tipos de nó e de conexão (com \
             descrição), os membros (id, tipo, texto e cor própria), as conexões tipadas (origem, \
             destino, tipo, seta e rótulo) e as anotações (notas soltas ligadas a um membro, marcadas \
             fora do diagrama). Sem coordenadas. Os ids curtos (n1, e1, t1, c1, a1) valem para esta \
             revisão: passe a revisão de volta em diagram_apply.",
            read_schema(),
        )
        .with_annotations(ToolAnnotations::new().read_only(true)),
        Tool::new(
            "diagram_apply",
            "Aplica um lote de mudanças num diagrama: tudo ou nada, numa só mudança que a pessoa \
             desfaz de uma vez. revisao é a revisão que você leu; se o diagrama mudou desde então, o \
             lote é recusado com REVISAO_DESATUALIZADA e a lista do que mudou. Operações: member_add \
             (tipo, texto, cor?, perto?, ref?), member_update (id, texto?, tipo?, cor?), member_leave \
             (id), edge_add (origem, destino, tipo, seta?, rotulo?, ref?), edge_update (id, tipo?, \
             seta?, rotulo?) e edge_remove (id). ref dá um nome a um membro ou conexão novos para usar \
             nas operações seguintes do mesmo lote. Um tipo que não existe é recusado com a lista de \
             tipos válidos; você não cria, altera nem exclui tipos.",
            apply_schema(),
        ),
    ]
}

fn read_schema() -> Arc<JsonObject> {
    schema(json!({
        "type": "object",
        "properties": {"id": {"type": "string", "description": "morgan://diagram/<id> ou o id"}},
        "required": ["id"]
    }))
}

fn apply_schema() -> Arc<JsonObject> {
    schema(json!({
        "type": "object",
        "properties": {
            "id": {"type": "string", "description": "morgan://diagram/<id> ou o id"},
            "revisao": {"type": "integer", "minimum": 0},
            "lote": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {"op": {"type": "string", "enum": [
                        "member_add", "member_update", "member_leave", "edge_add", "edge_update", "edge_remove"
                    ]}},
                    "required": ["op"]
                }
            }
        },
        "required": ["id", "revisao", "lote"]
    }))
}

/// The diagram tools' calls; `None` when `name` is not one of them.
pub fn call(
    core: &mut Core,
    ctx: &Ctx,
    name: &str,
    arguments: &JsonObject,
) -> Option<Result<Value, ToolError>> {
    match name {
        "diagram_read" => Some(read(core, ctx, arguments)),
        "diagram_apply" => Some(apply(core, ctx, arguments)),
        _ => None,
    }
}

fn read(core: &mut Core, ctx: &Ctx, arguments: &JsonObject) -> Result<Value, ToolError> {
    let id = id_of(arguments, "id", Kind::Diagram)?;
    Ok(core.diagram_read(ctx, &id)?)
}

fn apply(core: &mut Core, ctx: &Ctx, arguments: &JsonObject) -> Result<Value, ToolError> {
    let id = id_of(arguments, "id", Kind::Diagram)?;
    let revision = arguments
        .get("revisao")
        .and_then(Value::as_i64)
        .ok_or_else(|| {
            ToolError::Failed("diagram_apply pede revisao, o número que você leu".into())
        })?;
    let batch: Vec<DiagramOp> =
        serde_json::from_value(arguments.get("lote").cloned().unwrap_or(Value::Null))
            .map_err(|error| ToolError::Failed(format!("lote inválido: {error}")))?;
    let written = core.diagram_apply(ctx, &id, revision, batch)?;
    Ok(serde_json::to_value(written.value).unwrap_or(Value::Null))
}
