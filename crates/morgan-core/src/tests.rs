use super::*;

#[test]
fn opens_new_store_in_wal_mode_at_latest_schema() {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(&dir.path().join("s.sqlite3")).unwrap();
    let status = store.status().unwrap();
    assert_eq!(status.journal_mode, "wal");
    assert_eq!(status.schema_version, MIGRATIONS.len() as i64);
}

#[test]
fn reopening_keeps_schema_and_data() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("s.sqlite3");
    Store::open(&path)
        .unwrap()
        .conn
        .execute("INSERT INTO meta (key, value) VALUES ('k', 'v')", [])
        .unwrap();
    let store = Store::open(&path).unwrap();
    let value: String = store
        .conn
        .query_row("SELECT value FROM meta WHERE key = 'k'", [], |r| r.get(0))
        .unwrap();
    assert_eq!(value, "v");
}

#[test]
fn refuses_store_from_newer_build() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("s.sqlite3");
    Connection::open(&path)
        .unwrap()
        .pragma_update(None, "user_version", 999)
        .unwrap();
    assert!(matches!(
        Store::open(&path),
        Err(Error::SchemaTooNew { found: 999, .. })
    ));
}

#[test]
fn promotion_updates_shared_content_and_all_board_placements() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = Store::open(&dir.path().join("s.sqlite3")).unwrap();
    let mut first = OpenedBoard {
        board: Board::create("First").unwrap(),
        contents: Default::default(),
    };
    let (node_id, content_id) = first
        .create_node(NodeKind::PostIt, "Heading\nBody\ncontinued", 1.0, 2.0)
        .unwrap();
    store.save(&mut first).unwrap();
    let mut second = OpenedBoard {
        board: Board::create("Second").unwrap(),
        contents: Default::default(),
    };
    second
        .board
        .insert_node(NodeKind::PostIt, &content_id, 3.0, 4.0)
        .unwrap();
    store.save(&mut second).unwrap();

    store.promote_postit(&content_id).unwrap();

    let first = store.open_board(first.board.id()).unwrap();
    let second = store.open_board(second.board.id()).unwrap();
    assert_eq!(
        first
            .board
            .nodes()
            .iter()
            .find(|node| node.id == node_id)
            .unwrap()
            .kind,
        NodeKind::Doc
    );
    assert_eq!(second.board.nodes()[0].kind, NodeKind::Doc);
    let content = &first.contents[&content_id];
    assert_eq!(content.kind(), Some(NodeKind::Doc));
    assert_eq!(content.title(), "Heading");
    assert_eq!(content.blocks()[0].text, "Heading\nBody\ncontinued");
    assert_eq!(content.id(), content_id);
}

#[test]
fn applying_ui_promotion_propagates_to_other_boards() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = Store::open(&dir.path().join("s.sqlite3")).unwrap();
    let mut first = OpenedBoard {
        board: Board::create("First").unwrap(),
        contents: Default::default(),
    };
    let (_, content_id) = first
        .create_node(NodeKind::PostIt, "Title\nBody", 1.0, 2.0)
        .unwrap();
    store.save(&mut first).unwrap();
    let first_id = first.board.id().to_owned();
    let mut second = OpenedBoard {
        board: Board::create("Second").unwrap(),
        contents: Default::default(),
    };
    second
        .board
        .insert_node(NodeKind::PostIt, &content_id, 3.0, 4.0)
        .unwrap();
    store.save(&mut second).unwrap();

    let mut opened = store.open_board(&first_id).unwrap();
    let mut ui = store.open_board(&first_id).unwrap();
    ui.contents
        .get_mut(&content_id)
        .unwrap()
        .promote_postit()
        .unwrap();
    ui.board
        .promote_content(&content_id, NodeKind::Doc)
        .unwrap();
    let content_changes = ui
        .contents
        .get_mut(&content_id)
        .unwrap()
        .tracked_mut()
        .save_full();
    let board_changes = ui.board.tracked_mut().save_full();
    store
        .apply_changes(
            &mut opened,
            &[
                (content_id.clone(), content_changes),
                (first_id, board_changes),
            ],
        )
        .unwrap();

    assert_eq!(
        store.open_doc(&content_id).unwrap().kind(),
        Some(NodeKind::Doc)
    );
    let second = store.open_board(second.board.id()).unwrap();
    assert_eq!(second.board.nodes()[0].kind, NodeKind::Doc);
    assert_eq!(second.contents[&content_id].title(), "Title");
}

#[test]
fn a_post_it_the_ui_converts_to_a_todo_list_follows_on_its_board() {
    use automerge::{ObjType, ROOT, transaction::Transactable};
    let dir = tempfile::tempdir().unwrap();
    let mut store = Store::open(&dir.path().join("morgan.sqlite3")).unwrap();
    let mut first = store.open_default_board().unwrap();
    let (_, content_id) = first.create_node(NodeKind::PostIt, "", 1.0, 2.0).unwrap();
    store.save(&mut first).unwrap();
    let board_id = first.board.id().to_owned();

    let mut opened = store.open_board(&board_id).unwrap();
    let mut ui = store.open_board(&board_id).unwrap();
    {
        let doc = ui
            .contents
            .get_mut(&content_id)
            .unwrap()
            .tracked_mut()
            .doc_mut();
        doc.put(ROOT, "kind", "todo").unwrap();
        doc.delete(ROOT, "text").unwrap();
        let title = doc.put_object(ROOT, "title", ObjType::Text).unwrap();
        doc.splice_text(&title, 0, 0, "Launch").unwrap();
        doc.put_object(ROOT, "items", ObjType::Map).unwrap();
        doc.put_object(ROOT, "tag_ids", ObjType::List).unwrap();
    }
    ui.board
        .promote_content(&content_id, NodeKind::Todo)
        .unwrap();
    let content_changes = ui
        .contents
        .get_mut(&content_id)
        .unwrap()
        .tracked_mut()
        .save_full();
    let board_changes = ui.board.tracked_mut().save_full();
    store
        .apply_changes(
            &mut opened,
            &[
                (content_id.clone(), content_changes),
                (board_id.clone(), board_changes),
            ],
        )
        .unwrap();

    let list = store.open_todo(&content_id).unwrap();
    assert_eq!(list.title(), "Launch");
    let nodes = store.open_board(&board_id).unwrap().board.nodes();
    let node = nodes.iter().find(|n| n.content_id == content_id).unwrap();
    assert_eq!(node.kind, NodeKind::Todo);
}

#[test]
fn the_board_cutover_is_its_own_migration() {
    assert_eq!(
        super::MIGRATIONS[super::BOARD_CUTOVER_MIGRATION],
        "SELECT 1;"
    );
}
