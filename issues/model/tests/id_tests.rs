//! What people and agents type to name things.

use morgan_issues_model::{IssueKey, Priority, Target};

#[test]
fn a_key_is_read_from_any_of_its_spellings() {
    for text in ["MOR-28", "mor-28", "mi://issue/MOR-28"] {
        assert_eq!(text.parse(), Ok(IssueKey(28)), "{text}");
    }
    for text in ["28", "ABC-28", "MOR-", "MOR-x"] {
        assert!(text.parse::<IssueKey>().is_err(), "{text}");
    }
}

#[test]
fn a_target_is_an_issue_or_a_board() {
    assert_eq!("MOR-1".parse(), Ok(Target::Issue(IssueKey(1))));
    assert_eq!("tasks".parse(), Ok(Target::Board("tasks".into())));
    assert_eq!(
        "mi://board/tasks".parse(),
        Ok(Target::Board("tasks".into()))
    );
}

#[test]
fn a_key_crosses_the_wire_as_text() {
    let json = serde_json::to_string(&IssueKey(7)).unwrap();
    assert_eq!(json, "\"MOR-7\"");
    assert_eq!(
        serde_json::from_str::<IssueKey>(&json).unwrap(),
        IssueKey(7)
    );
}

#[test]
fn priorities_read_their_own_words_and_urgent_sorts_first() {
    let all = [
        Priority::Urgent,
        Priority::High,
        Priority::Medium,
        Priority::Low,
        Priority::None,
    ];
    assert!(all.is_sorted());
    for priority in all {
        assert_eq!(priority.word().parse(), Ok(priority));
    }
    assert!("highest".parse::<Priority>().is_err());
}

#[test]
fn a_comment_is_written_with_a_c_and_read_back() {
    let comment = morgan_issues_model::CommentId(14);
    assert_eq!(comment.to_string(), "c14");
    assert_eq!("c14".parse(), Ok(comment));
    for wrong in ["14", "c", "cx"] {
        assert!(wrong.parse::<morgan_issues_model::CommentId>().is_err());
    }
}
