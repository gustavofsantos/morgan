use super::*;

#[test]
fn resets_the_default_board_for_an_open_peer() {
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("morgan.sqlite3");
    let mut store = Store::open(&path).unwrap();
    let mut peer = Store::open(&path).unwrap();
    let small = reset(&mut store, Fixture::Small).unwrap();
    assert_eq!(small.board.nodes().len(), 4);
    assert_eq!(small.board.connections().len(), 2);
    assert_eq!(
        peer.open_default_board().unwrap().board.id(),
        small.board.id()
    );

    let empty = reset(&mut store, Fixture::Empty).unwrap();
    let reopened = peer.open_default_board().unwrap();
    assert_ne!(empty.board.id(), small.board.id());
    assert_eq!(reopened.board.id(), empty.board.id());
    assert!(reopened.board.nodes().is_empty());
    assert!(reopened.board.connections().is_empty());
}

#[test]
fn seeds_and_reopens_the_default_stress_fixture() {
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("morgan.sqlite3");
    let mut store = Store::open(&path).unwrap();
    reset(&mut store, Fixture::default_stress()).unwrap();

    let reopened = Store::open(&path).unwrap().open_default_board().unwrap();
    let nodes = reopened.board.nodes();
    let connections = reopened.board.connections();
    assert_eq!(nodes.len(), 500);
    assert_eq!(reopened.contents.len(), 500);
    assert_eq!(connections.len(), 300);
    let longest = reopened
        .contents
        .values()
        .map(|content| content.blocks().len())
        .max()
        .unwrap();
    assert_eq!(longest, 500, "the first stress doc is long");
    assert_eq!((nodes[499].x, nodes[499].y), (7680.0, 4940.0));
    assert!(
        connections
            .iter()
            .all(|edge| edge.from_node != edge.to_node)
    );
}

#[test]
fn the_small_fixture_has_a_doc_with_every_block_type() {
    let tmp = tempfile::tempdir().unwrap();
    let mut store = Store::open(&tmp.path().join("morgan.sqlite3")).unwrap();

    let small = reset(&mut store, Fixture::Small).unwrap();
    let notes = small
        .board
        .nodes()
        .into_iter()
        .find(|node| small.contents[&node.content_id].title() == "Product descriptions")
        .unwrap();
    let types: Vec<_> = small.contents[&notes.content_id]
        .blocks()
        .iter()
        .map(|block| block.block_type)
        .collect();
    assert_eq!(
        types,
        vec![
            crate::blocks::BlockType::Heading,
            crate::blocks::BlockType::Paragraph,
            crate::blocks::BlockType::ListItem,
            crate::blocks::BlockType::ListItem,
            crate::blocks::BlockType::ListItem,
            crate::blocks::BlockType::Quote,
            crate::blocks::BlockType::Code,
        ]
    );
}

#[test]
fn the_baseline_fixture_is_two_thousand_nodes_and_six_hundred_connections() {
    assert_eq!(
        Fixture::baseline(),
        Fixture::Stress {
            nodes: 2000,
            connections: 600
        }
    );
}

/// The baseline's mix through the same generator at a size a debug test can seed quickly:
/// seeding the full 2,000 nodes takes minutes in a debug build.
#[test]
fn a_generated_board_mixes_one_doc_in_three_and_keeps_its_connections() {
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("morgan.sqlite3");
    let mut store = Store::open(&path).unwrap();
    reset(
        &mut store,
        Fixture::Stress {
            nodes: 60,
            connections: 18,
        },
    )
    .unwrap();

    let reopened = Store::open(&path).unwrap().open_default_board().unwrap();
    let nodes = reopened.board.nodes();
    let docs = nodes
        .iter()
        .filter(|node| node.kind == crate::board::NodeKind::Doc)
        .count();
    assert_eq!(nodes.len(), 60);
    assert_eq!(
        docs, 20,
        "one node in three is a doc, as in the stress fixture"
    );
    assert_eq!(reopened.board.connections().len(), 18);
    assert_eq!(reopened.contents.len(), 60);
}
