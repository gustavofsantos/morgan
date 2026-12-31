//! A yes or no reaches the question it was given to, and no other.

use std::thread;
use std::time::Duration;

use morgan_issues_model::{Actor, Auth, AutomationOp, ErrorCode, Reply, RunState};

use crate::runs::Fixture;
use crate::tracker::ISSUE;

fn asking(name: &str, question: &str) -> String {
    format!(
        "name: {name}\nwhen: manual\nsteps:\n  - ask:\n      question: {question}\n      yes:\n        - comment: {name} goes\n"
    )
}

pub(crate) fn answer(fixture: &Fixture, auth: Auth, run: &str, question: u32, yes: bool) -> Reply {
    fixture.runner.answer(&AutomationOp::Answer {
        auth,
        run: run.to_owned(),
        question,
        yes,
    })
}

#[test]
fn what_was_said_on_the_issue_answers_nothing() {
    let fixture = Fixture::new();
    fixture.keep("ship", &asking("Ship", "Ship it?"));
    // Before the question is posted: a yes to another one, and an agent's own words.
    fixture
        .tracker
        .say(Actor::Agent("helper".to_owned()), "Done here.");
    fixture.tracker.say(Actor::Owner, "Yes");
    fixture.tracker.written.lock().unwrap().held = 2;
    let id = fixture.start("ship", Some(ISSUE));
    let run = fixture.until(&id, RunState::Waiting);
    fixture.tracker.say(Actor::Owner, "Yes");
    thread::sleep(Duration::from_millis(700));
    assert_eq!(fixture.tracker.done(), ["comment []: Ship it?"]);

    let waiting = || fixture.runner.answer(&AutomationOp::Waiting);
    assert_eq!(waiting(), Reply::Runs(vec![run.clone()]));
    let question = run.question.unwrap();
    assert_eq!(question.text, "Ship it?");
    let reply = answer(&fixture, Auth::Owner, &id, question.number, true);
    assert!(matches!(reply, Reply::Done(_)), "{reply:?}");
    let run = fixture.until(&id, RunState::Done);
    assert_eq!(run.question, None);
    assert_eq!(waiting(), Reply::Runs(Vec::new()));
    assert_eq!(fixture.tracker.done()[1], "comment []: Ship goes");
}

#[test]
fn an_answer_reaches_only_the_run_and_question_it_names() {
    let fixture = Fixture::new();
    let two = "name: Two\nwhen: manual\nsteps:\n  - ask: { question: First?, yes: [ { comment: first } ] }\n  - ask:\n      question: Delete?\n      yes:\n        - comment: gone\n";
    fixture.keep("two", two);
    let id = fixture.start("two", Some(ISSUE));
    let first = fixture.until(&id, RunState::Waiting).question.unwrap();
    for (auth, run, number) in [
        (Auth::Nothing, id.as_str(), first.number),
        (Auth::Owner, "none", first.number),
        (Auth::Owner, id.as_str(), first.number + 1),
    ] {
        let reply = answer(&fixture, auth, run, number, true);
        let Reply::Failed(failure) = reply else {
            panic!("{reply:?}")
        };
        assert_ne!(failure.code, ErrorCode::Internal);
    }
    answer(&fixture, Auth::Owner, &id, first.number, true);
    fixture.tracker.asked(3);
    fixture.until(&id, RunState::Waiting);
    // A second click on the first question is not taken for the second.
    let late = answer(&fixture, Auth::Owner, &id, first.number, true);
    assert!(matches!(late, Reply::Failed(_)), "{late:?}");
    answer(&fixture, Auth::Owner, &id, first.number + 1, false);
    fixture.until(&id, RunState::Done);
    assert_eq!(fixture.tracker.done().len(), 3);
}

#[test]
fn a_question_is_asked_without_the_spaces_around_it() {
    let block = "name: Block\nwhen: manual\nsteps:\n  - ask:\n      question: |\n        Ship it?\n      yes:\n        - comment: goes\n";
    let fixture = Fixture::new();
    fixture.keep("block", block);
    let id = fixture.start("block", Some(ISSUE));
    let question = fixture.until(&id, RunState::Waiting).question.unwrap();
    assert_eq!(question.text, "Ship it?");
}
