//! Steps carried out, against a fake agent and tracker.

use std::fs;

use morgan_issues_model::{Actor, AutomationOp, Reply, RunState};

use crate::runs::Fixture;
use crate::tracker::ISSUE;

const CREW: &str = r#"
name: Crew
when: manual
steps:
  - parallel:
      - agent: { name: One, prompt: first look }
      - agent: { name: Two, by: cursor, prompt: second look }
  - agent: { name: Sum, access: edit_code, prompt: "join {One}" }
  - if:
      step: Sum
      says: JOIN
      then:
        - comment: "{Sum} {"
        - move: done
      otherwise:
        - comment: not reached
  - file: { board: tasks, title: "after {One}" }
  - run: echo "on $MI_ISSUE" && touch ran
"#;

#[test]
fn every_step_is_carried_out_in_the_issues_workspace() {
    let workspace = tempfile::tempdir().unwrap();
    let mut fixture = Fixture::new();
    fixture.tracker.workspace = Some(workspace.path().into());
    fixture.rebuild();
    fixture.keep("crew", CREW);
    let id = fixture.start("crew", Some(ISSUE));
    let run = fixture.until(&id, RunState::Done);

    let done = fixture.tracker.done();
    assert_eq!(
        done,
        [
            "comment []: answered: join answered: first look {",
            "move done",
            "file tasks: after answered: first look",
        ]
    );
    assert!(workspace.path().join("ran").exists());
    let shell = run.steps.last().unwrap();
    assert_eq!(shell.output, "on MOR-1");
    assert!(run.steps.iter().any(|step| step.output == "It does"));

    // What each agent may do is said on its command line.
    let calls = fs::read_to_string(workspace.path().join("calls.log")).unwrap();
    assert!(calls.contains("--permission-mode dontAsk --tools Read,Grep,Glob"));
    assert!(calls.contains("--permission-mode acceptEdits"));
    assert!(calls.contains("--trust --mode ask"));
    assert!(calls.contains("The issue this is about follows"));
}

#[test]
fn a_question_waits_for_the_owners_yes_or_no() {
    let fixture = Fixture::new();
    let yaml = "name: Ask\nwhen: manual\nsteps:\n  - ask:\n      question: Ship it?\n      yes:\n        - move: done\n      no:\n        - move: todo\n";
    fixture.keep("ask", yaml);
    fixture.tracker.say(Actor::Owner, "yes");
    let id = fixture.start("ask", Some(ISSUE));
    fixture.until(&id, RunState::Waiting);
    // Neither an agent nor something else said answers it.
    fixture.tracker.say(Actor::Agent("other".to_owned()), "yes");
    fixture.tracker.say(Actor::Owner, "let me think");
    fixture.tracker.say(Actor::Owner, "No.");
    fixture.until(&id, RunState::Done);
    assert_eq!(
        fixture.tracker.done(),
        ["comment [\"Yes\", \"No\"]: Ship it?", "move todo"]
    );
}

#[test]
fn a_run_stops_when_told_and_takes_its_program_with_it() {
    let fixture = Fixture::new();
    let yaml = "name: Slow\nwhen: manual\nsteps:\n  - agent: { name: One, prompt: sleep please }\n  - run: touch never\n";
    fixture.keep("slow", yaml);
    let id = fixture.start("slow", None);
    assert!(fixture.runner.busy());
    fixture.stepping(&id);
    let stopped = fixture.runner.answer(&AutomationOp::Stop {
        auth: morgan_issues_model::Auth::Owner,
        run: id.clone(),
    });
    assert!(matches!(stopped, Reply::Done(_)), "{stopped:?}");
    let run = fixture.until(&id, RunState::Stopped);
    assert_eq!(run.steps.len(), 1);
}

#[test]
fn a_step_that_fails_or_takes_too_long_ends_the_run() {
    let fixture = Fixture::within(std::time::Duration::from_millis(300));
    for (id, prompt, why) in [
        ("bad", "fail please", "no luck"),
        ("slow", "sleep please", "took more than"),
    ] {
        let yaml = format!(
            "name: {id}\nwhen: manual\nsteps:\n  - agent: {{ name: One, prompt: {prompt} }}\n  - run: touch never\n"
        );
        fixture.keep(id, &yaml);
        let started = fixture.start(id, None);
        let run = fixture.until(&started, RunState::Failed);
        assert!(run.error.contains(why), "{}", run.error);
        assert_eq!(run.steps.len(), 1);
    }
}
