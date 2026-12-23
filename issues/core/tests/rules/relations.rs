//! Ties between issues.

use crate::support::{Tracker, refused};
use morgan_issues_model::{Auth, Command, ErrorCode, IssueDraft, IssueKey, Read, Reply, Write};

fn relate(issue: u32, relation: &str, other: u32) -> Write {
    Write::Relate {
        issue: IssueKey(issue),
        relation: relation.to_owned(),
        other: IssueKey(other),
    }
}

fn unrelate(issue: u32, relation: &str, other: u32) -> Write {
    Write::Unrelate {
        issue: IssueKey(issue),
        relation: relation.to_owned(),
        other: IssueKey(other),
    }
}

fn two_issues() -> Tracker {
    let mut tracker = Tracker::new();
    tracker.file(Auth::Owner, "One");
    tracker.file(Auth::Owner, "Two");
    tracker
}

fn ties(tracker: &mut Tracker, issue: u32) -> Vec<String> {
    tracker
        .show(IssueKey(issue))
        .relations
        .iter()
        .map(|tie| format!("{} {}", tie.id, tie.other))
        .collect()
}

#[test]
fn a_tie_reads_from_both_sides_and_is_undone_from_either() {
    let mut tracker = two_issues();
    tracker.done(Auth::Owner, relate(2, "depends-on", 1));
    assert_eq!(ties(&mut tracker, 2), ["depends-on MOR-1"]);
    assert_eq!(ties(&mut tracker, 1), ["blocks MOR-2"]);

    tracker.done(Auth::Owner, unrelate(1, "blocks", 2));
    assert_eq!(ties(&mut tracker, 2), [""; 0]);
}

#[test]
fn a_tie_is_made_once_between_two_different_issues() {
    let mut tracker = two_issues();
    tracker.done(Auth::Owner, relate(1, "related-to", 2));
    for wrong in [
        relate(2, "related-to", 1),
        relate(1, "depends-on", 1),
        relate(1, "no-such-word", 2),
        relate(1, "depends-on", 9),
        unrelate(1, "depends-on", 2),
    ] {
        let reply = tracker.write(Auth::Owner, wrong);
        assert!(matches!(reply, Reply::Failed(_)), "{reply:?}");
    }
    assert_eq!(ties(&mut tracker, 1), ["related-to MOR-2"]);
}

#[test]
fn an_agent_ties_with_a_token_and_only_the_owner_changes_the_types() {
    let mut tracker = two_issues();
    let token = tracker.token("planner", "tasks");
    tracker.done(token.clone(), relate(1, "subtask-of", 2));

    let add = |name: &str, inverse: &str| Write::AddRelationType {
        name: name.to_owned(),
        inverse: inverse.to_owned(),
        nests: false,
    };
    let reply = tracker.write(token.clone(), add("Led to", "Came from"));
    assert_eq!(refused(&reply).0, ErrorCode::Denied);
    let reply = tracker.write(token, Write::RemoveRelationType("subtask-of".into()));
    assert_eq!(refused(&reply).0, ErrorCode::Denied);

    tracker.done(Auth::Owner, add("Led to", "Came from"));
    tracker.done(Auth::Owner, add("Blocks", ""));
    tracker.done(Auth::Owner, relate(1, "came-from", 2));
    assert_eq!(ties(&mut tracker, 2), ["has-subtask MOR-1", "led-to MOR-1"]);

    let Reply::RelationTypes(kinds) = tracker.0.run(Command::Read(Read::RelationTypes)) else {
        panic!("no types")
    };
    let last = kinds.last().unwrap();
    assert_eq!(
        (last.id.as_str(), last.inverse_id.as_str()),
        ("blocks-2", "blocks-2")
    );
}

#[test]
fn every_type_can_be_removed_with_its_ties() {
    let mut tracker = two_issues();
    tracker.done(Auth::Owner, relate(1, "depends-on", 2));
    for id in ["depends-on", "related-to", "subtask-of", "duplicate-of"] {
        tracker.done(Auth::Owner, Write::RemoveRelationType(id.to_owned()));
    }
    assert_eq!(ties(&mut tracker, 1), [""; 0]);
    let reply = tracker.write(Auth::Owner, Write::RemoveRelationType("depends-on".into()));
    assert_eq!(refused(&reply).0, ErrorCode::Invalid);
}

#[test]
fn a_subtask_is_tied_to_its_parent_and_noted_on_it() {
    let mut tracker = two_issues();
    tracker.done(
        Auth::Owner,
        Write::CreateIssue(IssueDraft {
            title: "Part".to_owned(),
            parent: Some(IssueKey(1)),
            ..IssueDraft::default()
        }),
    );

    let view = tracker.show(IssueKey(1));

    let part = view.relations.iter().find(|tie| tie.child).unwrap();
    assert_eq!(part.other, IssueKey(3));
    let noted = view
        .history
        .iter()
        .any(|entry| entry.text == "added the subtask MOR-3");
    assert!(noted);
}
