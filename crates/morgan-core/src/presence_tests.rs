use crate::board::NodeKind;
use crate::presence::{PRESENCE_TTL_MS, PresenceInput};
use crate::{Error, Store};

fn fixture() -> (tempfile::TempDir, Store, String) {
    let dir = tempfile::tempdir().unwrap();
    let mut store = Store::open(&dir.path().join("store.sqlite")).unwrap();
    let board = store.open_default_board().unwrap();
    let id = board
        .board
        .nodes()
        .into_iter()
        .find(|node| node.kind == NodeKind::Doc)
        .unwrap()
        .content_id;
    (dir, store, id)
}
fn input(doc_id: &str, session_id: &str) -> PresenceInput {
    PresenceInput {
        doc_id: doc_id.into(),
        session_id: session_id.into(),
        writer_name: "A writer".into(),
        block_id: "block".into(),
        anchor: 1,
        head: 3,
    }
}

#[test]
fn peers_see_latest_per_session_without_changing_the_document_log() {
    let (dir, store, id) = fixture();
    let peer = Store::open(&dir.path().join("store.sqlite")).unwrap();
    let before: i64 = store
        .conn
        .query_row("SELECT COUNT(*) FROM doc_changes", [], |r| r.get(0))
        .unwrap();
    store.put_presence(&input(&id, "b")).unwrap();
    let mut updated = input(&id, "a");
    peer.put_presence(&updated).unwrap();
    updated.head = 8;
    peer.put_presence(&updated).unwrap();
    let records = store.presence(&id).unwrap();
    assert_eq!(
        records
            .iter()
            .map(|record| record.session_id.as_str())
            .collect::<Vec<_>>(),
        ["a", "b"]
    );
    assert_eq!(records[0].head, 8);
    assert_eq!(
        before,
        store
            .conn
            .query_row("SELECT COUNT(*) FROM doc_changes", [], |r| r
                .get::<_, i64>(0))
            .unwrap()
    );
    peer.clear_presence(&id, "a").unwrap();
    assert_eq!(store.presence(&id).unwrap().len(), 1);
}

#[test]
fn stale_sessions_expire_and_invalid_content_is_rejected() {
    let (_dir, store, id) = fixture();
    store.put_presence(&input(&id, "old")).unwrap();
    store
        .conn
        .execute(
            "UPDATE presence SET updated_at = ?1 WHERE session_id = 'old'",
            [crate::board::now_ms() - PRESENCE_TTL_MS],
        )
        .unwrap();
    assert!(store.presence(&id).unwrap().is_empty());
    store.put_presence(&input(&id, "new")).unwrap();
    let count: i64 = store
        .conn
        .query_row("SELECT COUNT(*) FROM presence", [], |r| r.get(0))
        .unwrap();
    assert_eq!(count, 1);
    assert!(matches!(
        store.put_presence(&input("missing", "session")),
        Err(Error::DocMissing(_))
    ));
    let mut invalid = input(&id, "");
    assert!(store.put_presence(&invalid).is_err());
    invalid.session_id = "session".into();
    invalid.anchor = usize::MAX;
    assert!(store.put_presence(&invalid).is_err());
}
