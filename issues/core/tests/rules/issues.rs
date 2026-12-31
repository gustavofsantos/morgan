//! Filing, moving and finding issues.

use crate::support::{Tracker, issue, moving, refused, wait_minutes};
use morgan_issues_model::{
    Actor, Auth, BoardPatch, Command, ErrorCode, IssuePatch, NewComment, Priority, Read, Reply,
    Write,
};

#[test]
fn keys_count_up_and_new_issues_start_in_the_intake_column() {
    let mut tracker = Tracker::new();
    let first = tracker.file(Auth::Owner, "One");
    let second = tracker.file(Auth::Owner, "Two");
    assert_eq!((first.0, second.0), (1, 2));
    let view = tracker.show(second);
    assert_eq!(view.column, "backlog");
    assert_eq!(view.history.len(), 1);
}

#[test]
fn an_agent_follows_the_column_rules_and_the_owner_need_not() {
    let mut tracker = Tracker::new();
    let key = tracker.file(Auth::Owner, "Fix it");
    let token = tracker.token("fixer", "tasks");

    let reply = tracker.write(token.clone(), moving(key, "done", None));
    assert_eq!(refused(&reply).0, ErrorCode::Denied);
    let reply = tracker.write(token.clone(), moving(key, "needs-me", None));
    assert!(refused(&reply).1.contains("--comment"));
    let reply = tracker.write(token.clone(), moving(key, "nowhere", None));
    assert_eq!(refused(&reply).0, ErrorCode::NotFound);
    assert_eq!(tracker.show(key).column, "backlog");

    tracker.done(token, moving(key, "needs-me", Some("Which one?")));
    let view = tracker.show(key);
    assert_eq!(view.column, "needs-me");
    assert_eq!(view.comments.len(), 1);
    assert_eq!(view.comments[0].author, Actor::Agent("fixer".into()));

    tracker.done(Auth::Owner, moving(key, "done", None));
    assert_eq!(tracker.show(key).column, "done");
}

#[test]
fn a_refused_move_leaves_no_comment_behind() {
    let mut tracker = Tracker::new();
    let key = tracker.file(Auth::Owner, "Fix it");
    let token = tracker.token("fixer", "tasks");
    let reply = tracker.write(token, moving(key, "needs-me", Some("   ")));
    assert_eq!(refused(&reply).0, ErrorCode::Invalid);
    assert_eq!(tracker.show(key).comments.len(), 0);
}

#[test]
fn cards_are_urgent_first_then_longest_in_the_column() {
    let mut tracker = Tracker::new();
    let old = tracker.file(Auth::Owner, "Old");
    wait_minutes(1);
    let new = tracker.file(Auth::Owner, "New");
    let urgent = tracker.file(Auth::Owner, "Urgent");
    let patch = IssuePatch {
        priority: Some(Priority::Urgent),
        ..IssuePatch::default()
    };
    tracker.done(
        Auth::Owner,
        Write::EditIssue {
            issue: urgent,
            patch,
        },
    );

    let reply = tracker.0.run(Command::Read(Read::Board("tasks".into())));
    let Reply::Board(board) = reply else {
        panic!("{reply:?}")
    };
    let keys: Vec<_> = board.columns[0].cards.iter().map(|card| card.key).collect();
    assert_eq!(keys, [urgent, old, new]);
}

#[test]
fn search_looks_at_titles_and_descriptions_in_any_case() {
    let mut tracker = Tracker::new();
    tracker.file(Auth::Owner, "Dead Letter queue");
    tracker.file(Auth::Owner, "Other");
    let patch = IssuePatch {
        title: Some("Renamed".into()),
        description: Some("about the dead letter".into()),
        priority: None,
        project: None,
    };
    let issue = morgan_issues_model::IssueKey(2);
    tracker.done(Auth::Owner, Write::EditIssue { issue, patch });

    let reply = tracker
        .0
        .run(Command::Read(Read::Search("dead LETTER".into())));
    let Reply::Issues(cards) = reply else {
        panic!("{reply:?}")
    };
    assert_eq!(cards.len(), 2);
}

#[test]
fn empty_and_endless_text_is_refused() {
    let mut tracker = Tracker::new();
    for title in ["  ", &"x".repeat(301)] {
        let reply = tracker.write(Auth::Owner, issue(title));
        assert_eq!(refused(&reply).0, ErrorCode::Invalid);
    }
}

#[test]
fn a_question_carries_ready_replies_within_limits() {
    let mut tracker = Tracker::new();
    let key = tracker.file(Auth::Owner, "Fix it");
    let token = tracker.token("fixer", "tasks");
    let ask = |answers: &[&str]| Write::Comment {
        issue: key,
        comment: NewComment {
            body: "Keep the old address?".to_owned(),
            answers: answers.iter().map(|&answer| answer.to_owned()).collect(),
        },
    };

    let too_long = "x".repeat(81);
    for wrong in [&["a", "b", "c", "d", "e", "f"][..], &[" "], &[&too_long]] {
        let reply = tracker.write(token.clone(), ask(wrong));
        assert_eq!(refused(&reply).0, ErrorCode::Invalid);
    }
    assert_eq!(tracker.show(key).comments.len(), 0);

    tracker.done(token, ask(&[" Yes ", "No"]));
    assert_eq!(tracker.show(key).comments[0].answers, ["Yes", "No"]);
}

#[test]
fn search_reads_comments_and_keys_too() {
    let mut tracker = Tracker::new();
    let key = tracker.file(Auth::Owner, "Fix it");
    tracker.file(Auth::Owner, "Other");
    let comment = NewComment {
        body: "The Arrows detach".to_owned(),
        answers: Vec::new(),
    };
    tracker.done(
        Auth::Owner,
        Write::Comment {
            issue: key,
            comment,
        },
    );
    for wanted in ["arrows", "mor-1"] {
        let reply = tracker
            .0
            .run(Command::Read(Read::Search(wanted.to_owned())));
        let Reply::Issues(cards) = reply else {
            panic!("{reply:?}")
        };
        assert_eq!(cards.len(), 1, "{wanted}");
        assert_eq!(cards[0].key, key);
    }
}

#[test]
fn an_issue_goes_to_another_board_under_that_boards_rules() {
    let mut tracker = Tracker::new();
    let key = tracker.file(Auth::Owner, "Fix it");
    tracker.done(
        Auth::Owner,
        Write::CreateBoard {
            name: "Later".to_owned(),
            patch: BoardPatch::default(),
        },
    );
    let token = tracker.token("fixer", "tasks");
    let to = |column: &str| Write::MoveIssue {
        issue: key,
        board: Some("later".to_owned()),
        column: column.to_owned(),
        comment: None,
    };
    let reply = tracker.write(token.clone(), to("done"));
    assert_eq!(refused(&reply).0, ErrorCode::Denied);
    tracker.done(token, to("doing"));
    let view = tracker.show(key);
    assert_eq!(
        (view.board.as_str(), view.column.as_str()),
        ("later", "doing")
    );
    assert!(view.history.last().unwrap().text.contains("Later › Doing"));
}

#[test]
fn a_card_asks_until_the_owner_says_something() {
    let mut tracker = Tracker::new();
    let key = tracker.file(Auth::Owner, "Fix it");
    let token = tracker.token("fixer", "tasks");
    let comment = |body: &str, answers: &[&str]| Write::Comment {
        issue: key,
        comment: NewComment {
            body: body.to_owned(),
            answers: answers.iter().map(|&answer| answer.to_owned()).collect(),
        },
    };
    let asks = |tracker: &mut Tracker| {
        let found = tracker.0.run(Command::Read(Read::Search("fix".to_owned())));
        let Reply::Issues(cards) = found else {
            panic!("{found:?}")
        };
        cards.iter().any(|card| card.asks)
    };

    tracker.done(token.clone(), comment("Looking at it", &[]));
    assert!(!asks(&mut tracker));
    tracker.done(token.clone(), comment("Keep it?", &["Yes", "No"]));
    // More from the agent does not answer it.
    tracker.done(token.clone(), comment("Still waiting", &[]));
    assert!(asks(&mut tracker));
    tracker.done(Auth::Owner, comment("Yes", &[]));
    assert!(!asks(&mut tracker));
    // Asked again, and then the issue is over.
    tracker.done(token, comment("Sure?", &["Yes"]));
    assert!(asks(&mut tracker));
    tracker.done(Auth::Owner, moving(key, "done", None));
    assert!(!asks(&mut tracker));
}
