//! Who may write, and for how long.

use crate::support::{Tracker, issue, refused, wait_minutes};
use morgan_issues_model::{Auth, Command, ErrorCode, Reply, Target, Write};

fn comment(key: morgan_issues_model::IssueKey) -> Write {
    Write::Comment {
        issue: key,
        body: "Found it.".to_owned(),
    }
}

#[test]
fn writing_needs_a_token_and_reading_does_not() {
    let mut tracker = Tracker::new();
    let key = tracker.file(Auth::Owner, "Fix it");
    for auth in [Auth::Nothing, Auth::Token("made-up".into())] {
        let reply = tracker.write(auth, comment(key));
        assert_eq!(refused(&reply).0, ErrorCode::Denied);
    }
    assert_eq!(tracker.show(key).title, "Fix it");
}

#[test]
fn a_held_issue_is_written_by_its_holder_alone() {
    let mut tracker = Tracker::new();
    let key = tracker.file(Auth::Owner, "Fix it");
    let fixer = tracker.token("arrow-fixer", "MOR-1");
    let other = tracker.token("other", "delivery");

    let reply = tracker.write(other.clone(), comment(key));
    assert_eq!(refused(&reply).0, ErrorCode::Held);
    assert!(refused(&reply).1.contains("arrow-fixer is writing MOR-1"));
    assert_eq!(tracker.show(key).held_by.as_deref(), Some("arrow-fixer"));

    let added = tracker.done(fixer.clone(), comment(key));
    assert_eq!(added, "Comment added by arrow-fixer");

    let Auth::Token(token) = fixer else {
        panic!("a token")
    };
    tracker.0.run(Command::ReleaseToken(token));
    tracker.done(other, comment(key));
}

#[test]
fn a_name_in_use_and_the_owners_name_are_refused() {
    let mut tracker = Tracker::new();
    tracker.token("arrow-fixer", "delivery");
    for name in ["arrow-fixer", "Owner", "  "] {
        let reply = tracker.0.run(Command::RequestToken {
            name: name.to_owned(),
            target: Target::Board("delivery".into()),
        });
        assert!(matches!(reply, Reply::Failed(_)), "{name}");
    }
}

#[test]
fn a_token_dies_after_ten_minutes_without_a_write() {
    let mut tracker = Tracker::new();
    let token = tracker.token("slow", "delivery");
    wait_minutes(9);
    let key = tracker.file(token.clone(), "In time");
    wait_minutes(9);
    tracker.done(token.clone(), comment(key));
    wait_minutes(10);
    let reply = tracker.write(token, issue("Too late"));
    assert_eq!(refused(&reply).0, ErrorCode::Denied);
    assert_eq!(tracker.show(key).held_by, None);
}

#[test]
fn a_token_writes_on_its_board_only() {
    let mut tracker = Tracker::new();
    tracker.board("Discovery");
    let token = tracker.token("scout", "discovery");
    let other = Write::CreateIssue(morgan_issues_model::IssueDraft {
        board: Some("delivery".into()),
        title: "Elsewhere".into(),
        ..Default::default()
    });
    let reply = tracker.write(token.clone(), other);
    assert!(refused(&reply).1.contains("your token is for board"));

    let reply = tracker.write(token, issue("Which board?"));
    assert!(refused(&reply).1.contains("--board"));
}

#[test]
fn a_token_for_something_unknown_is_refused() {
    let mut tracker = Tracker::new();
    for target in ["MOR-9", "nowhere"] {
        let reply = tracker.0.run(Command::RequestToken {
            name: "x".into(),
            target: target.parse().unwrap(),
        });
        assert_eq!(refused(&reply).0, ErrorCode::NotFound, "{target}");
    }
}
