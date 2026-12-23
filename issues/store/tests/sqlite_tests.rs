//! What is written stays in the file.

use morgan_issues_core::Store;
use morgan_issues_model::{Actor, HistoryEntry, Issue, IssueKey, Priority};
use morgan_issues_store::SqliteStore;

fn issue(title: &str) -> Issue {
    Issue {
        key: IssueKey(1),
        board: "tasks".into(),
        column: "todo".into(),
        title: title.into(),
        description: String::new(),
        priority: Priority::None,
        project: None,
        author: Actor::Owner,
        created_at: 1,
        moved_at: 1,
    }
}

#[test]
fn committed_rows_survive_reopening_and_the_rest_do_not() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("issues.db");
    let entry = HistoryEntry {
        author: Actor::Owner,
        at: 2,
        text: "created".into(),
        answers: Vec::new(),
    };
    {
        let mut store = SqliteStore::open(&path).unwrap();
        let mut tx = store.begin().unwrap();
        tx.put_issue(&issue("First")).unwrap();
        tx.put_issue(&issue("Second")).unwrap();
        tx.add_history(IssueKey(1), &entry).unwrap();
        tx.commit().unwrap();
        let mut dropped = store.begin().unwrap();
        dropped.put_issue(&issue("Never")).unwrap();
    }
    let mut store = SqliteStore::open(&path).unwrap();
    let tx = store.begin().unwrap();
    assert_eq!(tx.issues().unwrap(), [issue("Second")]);
    assert_eq!(tx.history(IssueKey(1)).unwrap(), [entry]);
    assert_eq!(tx.issue(IssueKey(2)).unwrap(), None);
}

#[test]
fn a_file_from_a_newer_version_is_refused() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("issues.db");
    rusqlite::Connection::open(&path)
        .unwrap()
        .pragma_update(None, "user_version", 99)
        .unwrap();
    let error = SqliteStore::open(&path).err().unwrap();
    assert!(error.to_string().contains("newer"));
}
