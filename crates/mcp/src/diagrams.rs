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
            "Reads a diagram: the revision, title, purpose, node and connection types (with descriptions), members (id, type, text and own color), typed connections (source, target, type, arrow and label) and annotations (loose notes linked to a member, marked as outside the diagram). No coordinates. The short ids (n1, e1, t1, c1, a1) are valid for this revision: pass the revision back in diagram_apply.",
            read_schema(),
        )
        .with_annotations(ToolAnnotations::new().read_only(true)),
        Tool::new(
            "diagram_apply",
            "Applies a batch of changes to a diagram: all or nothing, as a single change the person undoes at once. revisao is the revision you read; if the diagram changed since, the batch is refused with REVISAO_DESATUALIZADA and the list of what changed. Operations: member_add (tipo, texto, cor?, perto?, ref?), member_update (id, texto?, tipo?, cor?), member_leave (id), edge_add (origem, destino, tipo, seta?, rotulo?, ref?), edge_update (id, tipo?, seta?, rotulo?) and edge_remove (id). ref names a new member or connection so later operations of the same batch can use it. A type that does not exist is refused with the list of valid types; you do not create, change or delete types.",
            apply_schema(),
        ),
    ]
}

fn read_schema() -> Arc<JsonObject> {
    schema(json!({
        "type": "object",
        "properties": {"id": {"type": "string", "description": "morgan://diagram/<id> or the id"}},
        "required": ["id"]
    }))
}

fn apply_schema() -> Arc<JsonObject> {
    schema(json!({
        "type": "object",
        "properties": {
            "id": {"type": "string", "description": "morgan://diagram/<id> or the id"},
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
            ToolError::Failed("diagram_apply needs revisao, the number you read".into())
        })?;
    let batch: Vec<DiagramOp> =
        serde_json::from_value(arguments.get("lote").cloned().unwrap_or(Value::Null))
            .map_err(|error| ToolError::Failed(format!("invalid batch: {error}")))?;
    let written = core.diagram_apply(ctx, &id, revision, batch)?;
    Ok(serde_json::to_value(written.value).unwrap_or(Value::Null))
}
