//! Which question a yes answers.

use std::thread;
use std::time::Duration;

use morgan_issues_model::{Actor, HistoryEntry, RunState};

use crate::runs::Fixture;
use crate::tracker::ISSUE;

fn asking(name: &str, question: &str) -> String {
    format!(
        "name: {name}\nwhen: manual\nsteps:\n  - ask:\n      question: {question}\n      yes:\n        - comment: {name} goes\n"
    )
}

#[test]
fn one_yes_answers_one_question() {
    let fixture = Fixture::new();
    fixture.keep("ship", &asking("Ship", "Ship it?"));
    fixture.keep("delete", &asking("Delete", "Delete the data?"));
    let first = fixture.start("ship", Some(ISSUE));
    fixture.until(&first, RunState::Waiting);
    fixture.tracker.asked(1);
    let second = fixture.start("delete", Some(ISSUE));
    fixture.until(&second, RunState::Waiting);
    // The second waits its turn to ask.
    thread::sleep(Duration::from_millis(700));
    assert_eq!(fixture.tracker.done().len(), 1);

    fixture.tracker.say(Actor::Owner, "Yes");
    fixture.until_done(&first);
    fixture.tracker.asked(3);
    fixture.until(&second, RunState::Waiting);
    assert!(
        !fixture
            .tracker
            .done()
            .iter()
            .any(|done| done.ends_with("Delete goes"))
    );
    fixture.tracker.say(Actor::Owner, "Yes");
    fixture.until_done(&second);
}

#[test]
fn a_yes_to_someone_elses_later_question_is_not_taken() {
    let fixture = Fixture::new();
    fixture.keep("ship", &asking("Ship", "Ship it?"));
    let id = fixture.start("ship", Some(ISSUE));
    fixture.until(&id, RunState::Waiting);
    fixture.tracker.asked(1);
    let theirs = HistoryEntry {
        comment: None,
        author: Actor::Agent("helper".to_owned()),
        at: 0,
        text: "Drop the table?".to_owned(),
        answers: vec!["Yes".to_owned()],
    };
    fixture
        .tracker
        .written
        .lock()
        .unwrap()
        .comments
        .push(theirs);
    fixture.tracker.say(Actor::Owner, "Yes");
    thread::sleep(Duration::from_millis(700));
    assert_eq!(fixture.tracker.done().len(), 1);
    fixture.tracker.say(Actor::Owner, "No");
    fixture.until_done(&id);
}
