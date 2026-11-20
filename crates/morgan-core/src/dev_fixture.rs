//! Synthetic boards for browser tests and native WebView measurements.

use rusqlite::params;

use crate::{
    DEFAULT_BOARD_KEY, Error, Result, Store,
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
        Fixture::Small => "Sample board",
        Fixture::Stress { .. } => "Performance board",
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
    let (guide, _) = opened.create_node(NodeKind::Doc, "Getting started", 0.0, 0.0)?;
    let (tasks, _) = opened.create_node(NodeKind::Doc, "Project notes", 660.0, 150.0)?;
    let (drag_me, _) = opened.create_node(NodeKind::PostIt, "Drag me", 350.0, 50.0)?;
    let (review, _) =
        opened.create_node(NodeKind::PostIt, "Review the connection", 360.0, 290.0)?;
    opened
        .board
        .add_connection(&guide, &drag_me, Some("Next"))?;
    opened.board.add_connection(&review, &tasks, None)?;
    Ok(())
}

fn populate_stress(opened: &mut OpenedBoard, nodes: usize, connections: usize) -> Result<()> {
    if connections > nodes.saturating_mul(nodes.saturating_sub(1)) {
        return Err(Error::InvalidBoardEdit(
            "too few nodes for the requested connections".to_owned(),
        ));
    }

    let mut ids = Vec::with_capacity(nodes);
    for index in 0..nodes {
        let (kind, label) = if index % 3 == 0 {
            (NodeKind::Doc, "Document")
        } else {
            (NodeKind::PostIt, "Post-it")
        };
        let text = format!("{label} {}", index + 1);
        let x = (index % 25) as f64 * 320.0;
        let y = (index / 25) as f64 * 260.0;
        let (id, _) = opened.create_node(kind, &text, x, y)?;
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
