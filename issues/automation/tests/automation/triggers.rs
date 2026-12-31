//! What starts by itself, and turning it on.

use std::fs;

use jiff::ZonedDateTime;
use jiff::civil::date;
use morgan_issues_model::{Auth, AutomationOp, ErrorCode, Reply, RunState};

use crate::runs::Fixture;
use crate::tracker::ISSUE;

const COLUMN: &str = "name: Enter\nwhen:\n  column: { board: tasks, column: done }\nsteps:\n  # why\n  - comment: Arrived.\n";
const DAILY: &str =
    "name: Daily\nwhen:\n  schedule: { days: [thu], at: \"16:00\" }\nsteps:\n  - run: \"true\"\n";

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
fn a_run_waiting_for_an_answer_does_not_hide_an_agents_move() {
    let fixture = Fixture::new();
    fixture.keep("enter", COLUMN);
    fixture.keep(
        "asker",
        "name: Asker\nwhen: manual\nsteps:\n  - ask: { question: Go?, yes: [{ comment: ok }] }\n",
    );
    enable(&fixture, Auth::Owner, "enter", true);
    let asking = fixture.start("asker", Some(ISSUE));
    fixture.until(&asking, RunState::Waiting);
    fixture.runner.entered(ISSUE, "tasks", "done", true);
    assert_eq!(fixture.runs().len(), 2);
    fixture.runner.stop_all();
}

#[test]
fn an_issue_that_enters_the_column_starts_what_is_on() {
    let fixture = Fixture::new();
    fixture.keep("enter", COLUMN);
    fixture.runner.entered(ISSUE, "tasks", "done", false);
    assert_eq!(fixture.runs().len(), 0);

    let reply = enable(&fixture, Auth::Owner, "enter", true);
    assert!(matches!(reply, Reply::Done(_)), "{reply:?}");
    // The file is left as written: what is on is kept apart from it.
    let file = fixture.dir.path().join("automations/enter.yaml");
    assert_eq!(fs::read_to_string(&file).unwrap(), COLUMN);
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
    let slow =
        "name: Slow\nwhen:\n  column: { board: tasks, column: todo }\nsteps:\n  - run: sleep 30\n";
    fixture.keep("slow", slow);
    enable(&fixture, Auth::Owner, "slow", true);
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
    enable(&fixture, Auth::Owner, "daily", true);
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
    for (auth, id, code) in [
        (Auth::Nothing, "broken", ErrorCode::Denied),
        (Auth::Owner, "broken", ErrorCode::Invalid),
        (Auth::Owner, "none", ErrorCode::NotFound),
    ] {
        let reply = enable(&fixture, auth, id, true);
        let Reply::Failed(failure) = reply else {
            panic!("{id}: {reply:?}")
        };
        assert_eq!(failure.code, code, "{id}: {}", failure.message);
    }
}

#[test]
fn a_file_turns_nothing_on_and_a_change_turns_it_off() {
    let fixture = Fixture::new();
    let claims = format!("enabled: true\n{COLUMN}");
    fixture.keep("enter", &claims);
    fixture.runner.entered(ISSUE, "tasks", "done", false);
    assert_eq!(fixture.runs().len(), 0);
    assert_eq!(standing(&fixture), (false, false));

    enable(&fixture, Auth::Owner, "enter", true);
    assert_eq!(standing(&fixture), (true, false));
    fixture.keep("enter", &claims.replace("Arrived.", "Gone."));
    assert_eq!(standing(&fixture), (false, true));
    fixture.runner.entered(ISSUE, "tasks", "done", false);
    assert_eq!(fixture.runs().len(), 0);
    enable(&fixture, Auth::Owner, "enter", false);
    assert_eq!(standing(&fixture), (false, false));
}

/// Whether the only one is on, and whether it has to be turned on again.
fn standing(fixture: &Fixture) -> (bool, bool) {
    let reply = fixture.runner.answer(&AutomationOp::List);
    let Reply::Automations(all) = reply else {
        panic!("{reply:?}")
    };
    let one = all.first().unwrap();
    (one.enabled, one.changed)
}

#[test]
fn agents_that_keep_moving_stop_starting_it() {
    let fixture = Fixture::new();
    fixture.keep("enter", COLUMN);
    enable(&fixture, Auth::Owner, "enter", true);
    for _ in 0..25 {
        fixture.runner.entered(ISSUE, "tasks", "done", true);
        let id = fixture.runs()[0].id.clone();
        fixture.until(&id, RunState::Done);
    }
    assert_eq!(fixture.runs().len(), 20);
}
