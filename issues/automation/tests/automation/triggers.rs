//! What starts by itself, and turning it on.

use std::fs;

use jiff::ZonedDateTime;
use jiff::civil::date;
use morgan_issues_model::{Auth, AutomationOp, ErrorCode, Reply, RunState};

use crate::runs::Fixture;
use crate::tracker::ISSUE;

const COLUMN: &str = "name: Enter\nwhen:\n  column: { board: tasks, column: done }\nsteps:\n  # why\n  - comment: Arrived.\n";
const DAILY: &str = "name: Daily\nenabled: true\nwhen:\n  schedule: { days: [thu], at: \"16:00\" }\nsteps:\n  - run: \"true\"\n";

fn enable(fixture: &Fixture, auth: Auth, id: &str, on: bool) -> Reply {
    fixture.runner.answer(&AutomationOp::Enable {
        auth,
        id: id.to_owned(),
        on,
    })
}

/// The first days of 2020, in the past so that a run made now counts as of that minute. The 2nd
/// is a Thursday.
fn at(day: i8, hour: i8, second: i8) -> ZonedDateTime {
    date(2020, 1, day)
        .at(hour, 0, second, 0)
        .in_tz("UTC")
        .unwrap()
}

#[test]
fn an_issue_that_enters_the_column_starts_what_is_on() {
    let fixture = Fixture::new();
    fixture.keep("enter", COLUMN);
    fixture.runner.entered(ISSUE, "tasks", "done", false);
    assert_eq!(fixture.runs().len(), 0);

    let reply = enable(&fixture, Auth::Owner, "enter", true);
    assert!(matches!(reply, Reply::Done(_)), "{reply:?}");
    let file = fixture.dir.path().join("automations/enter.yaml");
    let edited = fs::read_to_string(&file).unwrap();
    assert!(
        edited.starts_with("name: Enter\nenabled: true\n"),
        "{edited}"
    );
    assert!(edited.contains("# why"));
    // Nothing waits for a time: the daemon may leave.
    assert!(!fixture.runner.busy());

    fixture.runner.entered(ISSUE, "tasks", "todo", false);
    assert_eq!(fixture.runs().len(), 0);
    // An agent still holding the issue is waited for.
    fixture.tracker.written.lock().unwrap().held = 2;
    fixture.runner.entered(ISSUE, "tasks", "done", false);
    let id = fixture.runs()[0].id.clone();
    fixture.until(&id, RunState::Done);
    assert_eq!(fixture.tracker.done(), ["comment []: Arrived."]);

    enable(&fixture, Auth::Owner, "enter", false);
    fixture.runner.entered(ISSUE, "tasks", "done", false);
    assert_eq!(fixture.runs().len(), 1);
}

#[test]
fn what_an_agent_does_during_a_run_on_the_issue_starts_nothing() {
    let fixture = Fixture::new();
    fixture.keep("enter", COLUMN);
    enable(&fixture, Auth::Owner, "enter", true);
    let slow = "name: Slow\nenabled: true\nwhen:\n  column: { board: tasks, column: todo }\nsteps:\n  - run: sleep 30\n";
    fixture.keep("slow", slow);
    fixture.runner.entered(ISSUE, "tasks", "todo", true);
    fixture.runner.entered(ISSUE, "tasks", "done", true);
    assert_eq!(fixture.runs().len(), 1);
    // The owner's move still does.
    fixture.runner.entered(ISSUE, "tasks", "done", false);
    assert_eq!(fixture.runs().len(), 2);
    fixture.runner.stop_all();
}

#[test]
fn a_time_of_the_day_starts_once_and_only_on_its_days() {
    let fixture = Fixture::new();
    fixture.keep("daily", DAILY);
    // A Wednesday, and then another hour.
    fixture.runner.tick_at(&at(1, 16, 0));
    fixture.runner.tick_at(&at(2, 15, 0));
    assert_eq!(fixture.runs().len(), 0);
    assert!(fixture.runner.busy(), "it waits for its time");

    fixture.runner.tick_at(&at(2, 16, 5));
    let id = fixture.runs()[0].id.clone();
    fixture.until_done(&id);
    fixture.runner.tick_at(&at(2, 16, 30));
    assert_eq!(fixture.runs().len(), 1);
}

#[test]
fn only_the_owner_turns_on_and_only_what_is_ready() {
    let fixture = Fixture::new();
    fixture.keep("broken", "name: Broken\nwhen: manual\nsteps: []\n");
    fixture.keep(
        "flow",
        "{ name: Flow, when: manual, steps: [ { run: ls } ] }\n",
    );
    for (auth, id, code) in [
        (Auth::Nothing, "broken", ErrorCode::Denied),
        (Auth::Owner, "broken", ErrorCode::Invalid),
        (Auth::Owner, "none", ErrorCode::NotFound),
        // A file written on one line is left alone.
        (Auth::Owner, "flow", ErrorCode::Invalid),
    ] {
        let reply = enable(&fixture, auth, id, true);
        let Reply::Failed(failure) = reply else {
            panic!("{id}: {reply:?}")
        };
        assert_eq!(failure.code, code, "{id}: {}", failure.message);
    }
}
