//! Boards and notes as MCP resources: every board is listed, and any item reads by its address.

use morgan_core::{Core, Ctx};
use morgan_protocol::{Board, Command};
use rmcp::model::{ReadResourceResult, Resource, ResourceContents, ResourceTemplate};

use crate::tools::ToolError;

const JSON: &str = "application/json";

pub fn list(core: &mut Core, ctx: &Ctx) -> Result<Vec<Resource>, ToolError> {
    let boards: Vec<Board> =
        serde_json::from_value(core.execute(ctx, Command::ListBoards)?).unwrap_or_default();
    Ok(boards
        .into_iter()
        .map(|board| {
            Resource::new(board.address, board.title)
                .with_description("Um quadro do Morgan, com as notas e as linhas.")
                .with_mime_type(JSON)
        })
        .collect())
}

pub fn templates() -> Vec<ResourceTemplate> {
    vec![
        ResourceTemplate::new("morgan://board/{id}", "Quadro")
            .with_description("Um quadro, com as notas e as linhas.")
            .with_mime_type(JSON),
        ResourceTemplate::new("morgan://note/{id}", "Nota")
            .with_description("Uma nota.")
            .with_mime_type(JSON),
    ]
}

pub fn read(core: &mut Core, ctx: &Ctx, uri: &str) -> Result<ReadResourceResult, ToolError> {
    let item = core.execute(
        ctx,
        Command::Read {
            uri: uri.to_owned(),
        },
    )?;
    let text = serde_json::to_string_pretty(&item).unwrap_or_default();
    let contents = ResourceContents::TextResourceContents {
        uri: uri.to_owned(),
        mime_type: Some(JSON.into()),
        text,
        meta: None,
    };
    Ok(ReadResourceResult::new(vec![contents]))
}
