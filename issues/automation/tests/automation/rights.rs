//! Who may run what, on which issue, and what is left of earlier runs.

use std::fs;

use morgan_issues_automation::{Programs, Runner};
use morgan_issues_model::{Auth, AutomationOp, ErrorCode, IssueKey, Reply, RunState};

use crate::runs::Fixture;
use crate::tracker::{Fake, ISSUE};

const SLOW: &str = "name: Slow\nwhen:\n  column: { board: tasks, column: done }\nsteps:\n  - run: sleep 30\n  - comment: Done.\n";

fn refused(reply: Reply, code: ErrorCode) -> String {
    let Reply::Failed(failure) = reply else {
        panic!("{reply:?}")
    };
    assert_eq!(failure.code, code, "{}", failure.message);
    failure.message
}

#[test]
fn only_the_owner_runs_and_only_what_is_ready() {
    let fixture = Fixture::new();
    fixture.keep("slow", SLOW);
    fixture.keep("broken", "name: Broken\nwhen: manual\nsteps: []\n");
    let agent = Auth::Token("abc".to_owned());
    refused(fixture.run(agent, "slow", Some(ISSUE)), ErrorCode::Denied);
    refused(fixture.run(Auth::Nothing, "slow", None), ErrorCode::Denied);
    let owner = || Auth::Owner;
    refused(fixture.run(owner(), "none", None), ErrorCode::NotFound);
    refused(fixture.run(owner(), "broken", None), ErrorCode::Invalid);
    refused(fixture.run(owner(), "slow", None), ErrorCode::Invalid);
    let other = Some(IssueKey(9));
    refused(fixture.run(owner(), "slow", other), ErrorCode::NotFound);

    let id = fixture.start("slow", Some(ISSUE));
    refused(fixture.run(owner(), "slow", Some(ISSUE)), ErrorCode::Held);
    let stop = |auth, run: &str| {
        let run = run.to_owned();
        fixture.runner.answer(&AutomationOp::Stop { auth, run })
    };
    refused(stop(Auth::Nothing, &id), ErrorCode::Denied);
    refused(stop(owner(), "other"), ErrorCode::NotFound);
    fixture.runner.stop_all();
    fixture.until(&id, RunState::Stopped);
}

#[test]
fn a_run_left_behind_is_marked_as_failed() {
    let fixture = Fixture::new();
    fixture.keep("slow", SLOW);
    let id = fixture.start("slow", Some(ISSUE));
    fixture.stepping(&id);
    let programs = Programs::new("claude".into(), "cursor-agent".into());
    let tracker = Box::new(Fake::default());
    // A daemon that starts on the same folder finds it unfinished.
    let next = Runner::new(fixture.dir.path().into(), tracker, programs);
    let Reply::Runs(runs) = next.answer(&AutomationOp::Runs(Some("slow".to_owned()))) else {
        panic!("no runs")
    };
    assert_eq!(runs[0].state, RunState::Failed);
    assert_eq!(runs[0].error, "Morgan stopped while it ran");
    assert!(runs[0].steps.iter().all(|step| step.state.ended()));
    fixture.runner.stop_all();
    fixture.until(&id, RunState::Stopped);
    let none = next.answer(&AutomationOp::Runs(Some("other".to_owned())));
    assert_eq!(none, Reply::Runs(Vec::new()));
}

#[test]
fn a_plan_says_the_steps_and_changes_nothing() {
    let fixture = Fixture::new();
    let yaml = "name: Plan\nwhen: manual\nsteps:\n  - agent: { name: One, prompt: look }\n  - if:\n      step: One\n      says: bad\n      then:\n        - move: todo\n      otherwise:\n        - move: done\n  - ask:\n      question: Sure?\n      yes: [{ run: make }]\n      no: [{ comment: Why }]\n";
    fixture.keep("plan", yaml);
    let plan = |id: &str| {
        fixture.runner.answer(&AutomationOp::Plan {
            id: id.to_owned(),
            issue: Some(ISSUE),
        })
    };
    let Reply::Plan(lines) = plan("plan") else {
        panic!("no plan")
    };
    assert_eq!(
        lines,
        [
            "Ask Claude “One” to read the code",
            "If One says “bad”",
            "  Move MOR-1 to todo",
            "Otherwise",
            "  Move MOR-1 to done",
            "Ask you: Sure?",
            "If you say yes",
            "  Run `make` on this computer",
            "If you say no",
            "  Comment on MOR-1: Why",
        ]
    );
    refused(plan("none"), ErrorCode::NotFound);
    assert!(fixture.tracker.done().is_empty() && !fixture.runner.busy());
    assert!(!fs::exists(fixture.dir.path().join("automations/runs")).unwrap());
}
