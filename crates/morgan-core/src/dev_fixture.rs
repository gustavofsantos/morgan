//! Synthetic boards for browser tests and native WebView measurements.

use rusqlite::params;

use crate::{
    DEFAULT_BOARD_KEY, Error, Result, Store,
    blocks::{Attr, BlockType},
    board::{Board, NodeKind, OpenedBoard},
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Fixture {
    Empty,
    Small,
    Stress { nodes: usize, connections: usize },
}

impl Fixture {
    pub const fn default_stress() -> Self {
        Self::Stress {
            nodes: 500,
            connections: 300,
        }
    }
}

/// Installs a clean fixture as the default board in one SQLite transaction.
/// Using a new board ID keeps existing readers and open MCP connections valid.
pub fn reset(store: &mut Store, fixture: Fixture) -> Result<OpenedBoard> {
    let title = match fixture {
        Fixture::Empty => "Empty board",
        Fixture::Small => "Summer sale launch",
        Fixture::Stress { .. } => "Full catalog",
    };
    let mut opened = OpenedBoard {
        board: Board::create(title)?,
        contents: Default::default(),
    };

    match fixture {
        Fixture::Empty => {}
        Fixture::Small => populate_small(&mut opened)?,
        Fixture::Stress { nodes, connections } => populate_stress(&mut opened, nodes, connections)?,
    }

    let id = opened.board.id().to_owned();
    store.save_with(&mut opened, |tx| {
        tx.execute(
            "INSERT INTO meta (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![DEFAULT_BOARD_KEY, id],
        )?;
        Ok(())
    })?;
    Ok(opened)
}

fn populate_small(opened: &mut OpenedBoard) -> Result<()> {
    let (guide, _) = opened.create_node(NodeKind::Doc, "Launch checklist", 0.0, 0.0)?;
    let (tasks, tasks_content) =
        opened.create_node(NodeKind::Doc, "Product descriptions", 660.0, 150.0)?;
    add_sample_blocks(opened, &tasks_content)?;
    let (drag_me, _) =
        opened.create_node(NodeKind::PostIt, "Photograph the linen range", 350.0, 50.0)?;
    let (review, _) = opened.create_node(
        NodeKind::PostIt,
        "Priya: confirm stock counts",
        360.0,
        290.0,
    )?;
    opened
        .board
        .add_connection(&guide, &drag_me, Some("Next"))?;
    opened.board.add_connection(&review, &tasks, None)?;
    Ok(())
}

/// One block of every type, so the editor and the minimized preview have something to show.
fn add_sample_blocks(opened: &mut OpenedBoard, content_id: &str) -> Result<()> {
    let doc = opened
        .contents
        .get_mut(content_id)
        .ok_or_else(|| Error::DocMissing(content_id.to_owned()))?;
    let heading = doc.insert_block(None, BlockType::Heading, "Product descriptions")?;
    doc.set_attr(&heading, "level", Attr::Int(1))?;
    let mut last = doc.insert_block(
        Some(&heading),
        BlockType::Paragraph,
        "Every product line is a block with a stable id; Maya and her agents edit the same text.",
    )?;
    for (list, text) in [
        ("bullet", "Draft copy for the linen range"),
        ("ordered", "Review with Maya"),
        ("check", "Publish before the sale"),
    ] {
        last = doc.insert_block(Some(&last), BlockType::ListItem, text)?;
        doc.set_attr(&last, "list", Attr::Str(list.to_owned()))?;
    }
    last = doc.insert_block(
        Some(&last),
        BlockType::Quote,
        "Photos first, then prices, then copy.",
    )?;
    doc.insert_block(
        Some(&last),
        BlockType::Code,
        "SKU LIN-NAP-042: linen napkins, set of four",
    )?;
    Ok(())
}

/// The first stress doc is long, to measure typing in a big document.
fn add_long_doc(opened: &mut OpenedBoard, content_id: &str) -> Result<()> {
    let doc = opened
        .contents
        .get_mut(content_id)
        .ok_or_else(|| Error::DocMissing(content_id.to_owned()))?;
    let mut last: Option<String> = None;
    for index in 0..LONG_DOC_BLOCKS {
        let text = format!(
            "Block {index}: stoneware mugs, linen napkins and oak boards are back in stock."
        );
        last = Some(doc.insert_block(last.as_deref(), BlockType::Paragraph, &text)?);
    }
    Ok(())
}

const LONG_DOC_BLOCKS: usize = 500;

fn populate_stress(opened: &mut OpenedBoard, nodes: usize, connections: usize) -> Result<()> {
    if connections > nodes.saturating_mul(nodes.saturating_sub(1)) {
        return Err(Error::InvalidBoardEdit(
            "too few nodes for the requested connections".to_owned(),
        ));
    }

    let mut ids = Vec::with_capacity(nodes);
    for index in 0..nodes {
        let (kind, label) = if index % 3 == 0 {
            (NodeKind::Doc, "Product page")
        } else {
            (NodeKind::PostIt, "Restock")
        };
        let text = format!("{label} {}", index + 1);
        let x = (index % 25) as f64 * 320.0;
        let y = (index / 25) as f64 * 260.0;
        let (id, content_id) = opened.create_node(kind, &text, x, y)?;
        if index == 0 {
            add_long_doc(opened, &content_id)?;
        }
        ids.push(id);
    }

    for index in 0..connections {
        let from = index % nodes;
        let to = (from + 1 + index / nodes) % nodes;
        let label = (index % 8 == 0).then_some("Related");
        opened.board.add_connection(&ids[from], &ids[to], label)?;
    }
    Ok(())
}

#[cfg(test)]
#[path = "dev_fixture_tests.rs"]
mod tests;
