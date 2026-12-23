//! Setting issues aside and removing them for good.

use crate::support::{Tracker, refused};
use morgan_issues_model::{Auth, Command, ErrorCode, IssueKey, Read, Reply, Write};

fn archive(issue: u32, archived: bool) -> Write {
    Write::ArchiveIssue {
        issue: IssueKey(issue),
        archived,
    }
}

fn found(tracker: &mut Tracker, read: Read) -> Vec<u32> {
    let reply = tracker.0.run(Command::Read(read));
    let Reply::Issues(cards) = reply else {
        panic!("{reply:?}")
    };
    cards.iter().map(|card| card.key.0).collect()
}

#[test]
fn an_archived_issue_leaves_the_lists_until_restored() {
    let mut tracker = Tracker::new();
    tracker.file(Auth::Owner, "One");

    tracker.done(Auth::Owner, archive(1, true));
    assert_eq!(found(&mut tracker, Read::Search(String::new())), [0; 0]);
    assert_eq!(found(&mut tracker, Read::Archived), [1]);
    assert!(tracker.show(IssueKey(1)).archived);

    tracker.done(Auth::Owner, archive(1, false));
    assert_eq!(found(&mut tracker, Read::Search(String::new())), [1]);
}

#[test]
fn a_deleted_issue_is_gone_and_its_number_is_not_given_again() {
    let mut tracker = Tracker::new();
    tracker.file(Auth::Owner, "One");

    tracker.done(Auth::Owner, Write::DeleteIssue(IssueKey(1)));
    let reply = tracker.0.run(Command::Read(Read::Issue(IssueKey(1))));

    assert_eq!(refused(&reply).0, ErrorCode::NotFound);
    assert_eq!(tracker.file(Auth::Owner, "Two"), IssueKey(2));
}

#[test]
fn an_agent_archives_with_a_token_and_never_deletes() {
    let mut tracker = Tracker::new();
    tracker.file(Auth::Owner, "One");
    let token = tracker.token("x", "tasks");

    let reply = tracker.write(token.clone(), Write::DeleteIssue(IssueKey(1)));
    assert_eq!(refused(&reply).0, ErrorCode::Denied);
    tracker.done(token, archive(1, true));
}
