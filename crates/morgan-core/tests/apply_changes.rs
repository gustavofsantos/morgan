//! Acceptance: the UI replica sends only its new Automerge changes; the core
//! applies them to its copy and appends them to `doc_changes` in one transaction.

use automerge::{AutoCommit, ObjType, ROOT, ReadDoc, transaction::Transactable};
use morgan_core::board::OpenedBoard;
use morgan_core::{Error, Store};

struct Fixture {
    _dir: tempfile::TempDir,
    path: std::path::PathBuf,
    store: Store,
    opened: OpenedBoard,
}

fn fixture() -> Fixture {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("morgan.sqlite3");
    let mut store = Store::open(&path).unwrap();
    let opened = store.open_default_board().unwrap();
    Fixture {
        _dir: dir,
        path,
        store,
        opened,
    }
}

/// What the UI does: load the snapshot into its own replica (its own actor id).
fn ui_replica_of_board(opened: &mut OpenedBoard) -> AutoCommit {
    AutoCommit::load(&opened.board.tracked_mut().save_full()).unwrap()
}

fn nodes_obj(doc: &AutoCommit) -> automerge::ObjId {
    doc.get(ROOT, "nodes").unwrap().unwrap().1
}

fn change_rows(path: &std::path::Path) -> Vec<(i64, String)> {
    let conn = rusqlite::Connection::open(path).unwrap();
    let mut statement = conn
        .prepare("SELECT seq, doc_id FROM doc_changes ORDER BY seq")
        .unwrap();
    statement
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
        .unwrap()
        .map(Result::unwrap)
        .collect()
}

/// Moves the first node in the UI replica and returns only the new changes.
fn move_first_node(ui: &mut AutoCommit, x: f64) -> (String, Vec<u8>) {
    let before = ui.get_heads();
    let nodes = nodes_obj(ui);
    let (node_id, node_obj) = {
        let item = ui.map_range(&nodes, ..).next().unwrap();
        (item.key.to_string(), item.id())
    };
    ui.put(&node_obj, "x", x).unwrap();
    (node_id, ui.save_after(&before))
}

#[test]
fn a_change_from_the_ui_actor_is_stored_and_survives_reopen() {
    let mut f = fixture();
    let mut ui = ui_replica_of_board(&mut f.opened);
    let board_id = f.opened.board.id().to_owned();
    let (node_id, bytes) = move_first_node(&mut ui, 777.0);

    f.store
        .apply_changes(&mut f.opened, &[(board_id, bytes)])
        .unwrap();

    let in_core = f
        .opened
        .board
        .nodes()
        .into_iter()
        .find(|n| n.id == node_id)
        .unwrap();
    assert_eq!(in_core.x, 777.0, "the core's copy has the change");
    let reopened = Store::open(&f.path).unwrap().open_default_board().unwrap();
    let stored = reopened
        .board
        .nodes()
        .into_iter()
        .find(|n| n.id == node_id)
        .unwrap();
    assert_eq!(stored.x, 777.0, "the change is in the store");
}

#[test]
fn sending_the_same_changes_twice_stores_them_once() {
    let mut f = fixture();
    let mut ui = ui_replica_of_board(&mut f.opened);
    let board_id = f.opened.board.id().to_owned();
    let (_, bytes) = move_first_node(&mut ui, 5.0);

    f.store
        .apply_changes(&mut f.opened, &[(board_id.clone(), bytes.clone())])
        .unwrap();
    let after_first = change_rows(&f.path).len();
    f.store
        .apply_changes(&mut f.opened, &[(board_id, bytes)])
        .unwrap();

    assert_eq!(
        change_rows(&f.path).len(),
        after_first,
        "a retry adds no rows"
    );
}

#[test]
fn a_new_content_doc_is_registered_before_the_board_change_that_points_at_it() {
    let mut f = fixture();
    let mut ui = ui_replica_of_board(&mut f.opened);
    let board_id = f.opened.board.id().to_owned();

    let content_id = uuid::Uuid::now_v7().to_string();
    let mut content = AutoCommit::new();
    content.put(ROOT, "kind", "postit").unwrap();
    let text = content.put_object(ROOT, "text", ObjType::Text).unwrap();
    content.splice_text(&text, 0, 0, "from the UI").unwrap();

    let before = ui.get_heads();
    let nodes = nodes_obj(&ui);
    let node = ui
        .put_object(
            &nodes,
            uuid::Uuid::now_v7().to_string().as_str(),
            ObjType::Map,
        )
        .unwrap();
    for (key, value) in [
        ("kind", "postit"),
        ("content_id", content_id.as_str()),
        ("mode", "minimized"),
        ("z", "b"),
    ] {
        ui.put(&node, key, value).unwrap();
    }
    for (key, value) in [("x", 1.0), ("y", 2.0), ("w", 180.0), ("h", 150.0)] {
        ui.put(&node, key, value).unwrap();
    }
    let board_bytes = ui.save_after(&before);

    // Board first on purpose: the core must still register the content first.
    f.store
        .apply_changes(
            &mut f.opened,
            &[
                (board_id.clone(), board_bytes),
                (content_id.clone(), content.save()),
            ],
        )
        .unwrap();

    let rows = change_rows(&f.path);
    let seq_of = |id: &str| rows.iter().rev().find(|(_, doc)| doc == id).unwrap().0;
    assert!(
        seq_of(&content_id) < seq_of(&board_id),
        "content row precedes the board row"
    );
    let kind: String = rusqlite::Connection::open(&f.path)
        .unwrap()
        .query_row(
            "SELECT kind FROM docs WHERE id = ?1",
            [&content_id],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(kind, "postit");
    let reopened = Store::open(&f.path).unwrap().open_default_board().unwrap();
    assert_eq!(reopened.contents[&content_id].title(), "from the UI");
}

#[test]
fn changes_with_missing_dependencies_are_rejected_and_nothing_is_stored() {
    let mut f = fixture();
    let mut ui = ui_replica_of_board(&mut f.opened);
    let board_id = f.opened.board.id().to_owned();
    let (_, _never_sent) = move_first_node(&mut ui, 1.0);
    let (_, depends_on_unsent) = move_first_node(&mut ui, 2.0);
    let rows_before = change_rows(&f.path).len();
    let nodes_before = f.opened.board.nodes();

    let result = f
        .store
        .apply_changes(&mut f.opened, &[(board_id, depends_on_unsent)]);

    assert!(
        matches!(result, Err(Error::MissingDeps { .. })),
        "got {result:?}"
    );
    assert_eq!(change_rows(&f.path).len(), rows_before);
    assert_eq!(
        f.opened.board.nodes(),
        nodes_before,
        "the core's copy is unchanged"
    );
}

#[test]
fn one_bad_doc_in_a_batch_stores_nothing() {
    let mut f = fixture();
    let mut ui = ui_replica_of_board(&mut f.opened);
    let board_id = f.opened.board.id().to_owned();
    let (_, good) = move_first_node(&mut ui, 3.0);
    let rows_before = change_rows(&f.path).len();

    let result = f.store.apply_changes(
        &mut f.opened,
        &[
            (board_id, good),
            (uuid::Uuid::now_v7().to_string(), b"not automerge".to_vec()),
        ],
    );

    assert!(result.is_err());
    assert_eq!(change_rows(&f.path).len(), rows_before);
}

#[test]
fn a_new_doc_needs_a_v7_id_and_a_known_kind() {
    let mut f = fixture();
    let mut no_kind = AutoCommit::new();
    no_kind.put(ROOT, "title", "x").unwrap();
    let mut postit = AutoCommit::new();
    postit.put(ROOT, "kind", "postit").unwrap();

    let unknown_kind = f.store.apply_changes(
        &mut f.opened,
        &[(uuid::Uuid::now_v7().to_string(), no_kind.save())],
    );
    let v4_id = f.store.apply_changes(
        &mut f.opened,
        &[(uuid::Uuid::new_v4().to_string(), postit.save())],
    );

    assert!(
        matches!(unknown_kind, Err(Error::MalformedDoc(_))),
        "got {unknown_kind:?}"
    );
    assert!(
        matches!(v4_id, Err(Error::MalformedDoc(_))),
        "got {v4_id:?}"
    );
}

/// Bytes the UI's Automerge (JS) produced. In JS a plain string field becomes
/// Text; the core reads `kind` as a scalar, so the UI must write it as
/// `ImmutableString`. Generated with:
/// `A.save(A.from({ kind: new A.ImmutableString('postit'), text: 'x' }))`
const JS_POSTIT: &str = "hW9Kg/ZnOZkAmQEBEB/ldJMjM9UvnCB3uqiTWtYBDklN4OFCKJxUfs6+OujW/3mB7yxJ3iOHDlt7hl/YADUGAQIDAhMCIwZAAlYCCwEEAgQTBBUNIQIjAjQCQgRWBFcHgAECfwB/AX8Df4q+gtgGfwB/BwACfwAAAn8CAAJ/AH4Ea2luZAR0ZXh0AAEDAAMBAgF9AQQBfWYAFnBvc3RpdHgDAAA=";
/// Same doc with `kind` as a plain JS string (Text): must be rejected, not stored as "unknown".
const JS_POSTIT_KIND_AS_TEXT: &str = "hW9Kg3lholAAqAEBEKbk/5B1RdNcfHG4KqnbVVQB4RN/fw6tB0sP2B8B3E0HLGasTFrCilUQy3Ja4wrtOo8GAQIDAhMCIwZAAlYCDAEEAgYRBhMJFQ0hAiMCNAJCBFYEVweAAQJ/AH8Bfwl/ir6C2AZ/AH8HAAIHAAACBgF/AgADBQAAAQACfgADBAF/eX4Ea2luZAR0ZXh0AAcJAAkBAgcCBAcBAgAHFnBvc3RpdHgJAAA=";

fn decode(b64: &str) -> Vec<u8> {
    use base64::Engine;
    base64::engine::general_purpose::STANDARD
        .decode(b64)
        .unwrap()
}

#[test]
fn a_content_doc_created_by_the_js_replica_is_accepted() {
    let mut f = fixture();
    let id = uuid::Uuid::now_v7().to_string();

    f.store
        .apply_changes(&mut f.opened, &[(id.clone(), decode(JS_POSTIT))])
        .unwrap();

    assert_eq!(f.opened.contents[&id].title(), "x");
    let kind_as_text = f.store.apply_changes(
        &mut f.opened,
        &[(
            uuid::Uuid::now_v7().to_string(),
            decode(JS_POSTIT_KIND_AS_TEXT),
        )],
    );
    assert!(
        matches!(kind_as_text, Err(Error::MalformedDoc(_))),
        "got {kind_as_text:?}"
    );
}
