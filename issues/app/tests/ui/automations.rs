//! Automations: listed, read, run on an issue, followed and stopped.

use std::sync::Arc;

use gpui_kit::TestAppContext;
use morgan_issues_app::Backend;
use morgan_issues_model::{
    Access, Auth, AutomationOp, AutomationRun, Command, Condition, IssueKey, NewComment,
    NewIssueStep, Priority, Question, Reply, RunQuestion, RunState, RunStep, Step, Trigger,
    Weekday, Write,
};

use crate::canned::{agent, crew};
use crate::support::{App, Memory, tracker};

fn run(id: &str, state: RunState) -> AutomationRun {
    AutomationRun {
        id: id.to_owned(),
        automation: "crew".to_owned(),
        name: "Review crew".to_owned(),
        issue: Some(IssueKey(1)),
        started_at: 1_000,
        ended_at: None,
        state,
        error: if state == RunState::Failed {
            "no luck".to_owned()
        } else {
            String::new()
        },
        steps: vec![RunStep {
            label: "Ask Claude".to_owned(),
            state,
            output: "All good".to_owned(),
        }],
        question: (state == RunState::Waiting).then(|| RunQuestion {
            number: 3,
            text: "Ship it?".to_owned(),
        }),
    }
}

/// Every kind of thing a step can change.
fn everything() -> Vec<Step> {
    let file = NewIssueStep {
        board: "tasks".to_owned(),
        title: "Next".to_owned(),
        priority: Priority::None,
    };
    let condition = Condition {
        step: "Look".to_owned(),
        says: "bad".to_owned(),
        then: vec![Step::File(file)],
        otherwise: vec![Step::Run("make".to_owned())],
    };
    let question = Question {
        question: "Ship?".to_owned(),
        yes: vec![Step::Move("done".to_owned())],
        no: vec![Step::Comment("Why".to_owned())],
    };
    vec![
        Step::Parallel(vec![agent(Access::RunCommands), agent(Access::EditCode)]),
        Step::If(condition),
        Step::Ask(question),
    ]
}

fn open(memory: &Arc<Memory>, cx: &mut TestAppContext, then: impl FnOnce(&mut App<'_>)) {
    let mut app = App::open(memory, cx);
    app.click("automations-row");
    app.click("automation-crew");
    then(&mut app);
}

#[gpui_kit::test]
fn one_is_run_on_an_issue_and_its_runs_are_followed_and_stopped(cx: &mut TestAppContext) {
    let memory = tracker();
    memory.file("Fix the door");
    {
        let mut automations = memory.2.lock().unwrap();
        automations.report = Some(crew(Trigger::Manual, everything()));
        automations.runs = vec![run("b", RunState::Waiting), run("a", RunState::Failed)];
    }
    open(&memory, cx, |app| {
        assert!(app.shows("run-automation"));
        assert!(app.shows("run-issue-b"));
        // Opening another closes the latest; choosing it again closes it too.
        app.click("run-a");
        app.click("run-a");
        app.click("stop-b");
        app.wait();
        app.click("run-automation");
        app.keys("down down enter");
        app.wait();
        app.click("run-issue-b");
        app.wait();
        assert!(app.shows("toggle-properties"));
    });
    let asked = memory.2.lock().unwrap().asked.clone();
    assert_eq!(
        asked,
        [
            AutomationOp::Stop {
                auth: Auth::Owner,
                run: "b".to_owned()
            },
            AutomationOp::Run {
                auth: Auth::Owner,
                id: "crew".to_owned(),
                issue: Some(IssueKey(1))
            },
        ]
    );
}

#[gpui_kit::test]
fn one_on_a_schedule_runs_without_an_issue_and_one_with_problems_does_not(cx: &mut TestAppContext) {
    let memory = tracker();
    let schedule = Trigger::Schedule {
        days: vec![Weekday::Fri],
        at: "16:00".to_owned(),
    };
    {
        let mut automations = memory.2.lock().unwrap();
        automations.report = Some(crew(schedule, vec![agent(Access::ReadCode)]));
        automations.refusal = Some("it is already running".to_owned());
    }
    open(&memory, cx, |app| {
        app.click("run-automation");
        app.wait();
        // What was deleted gives way to the list.
        memory.2.lock().unwrap().report = None;
        app.wait();
        assert!(!app.shows("run-automation"));
        assert!(!app.shows("automation-crew"));
    });
    assert_eq!(memory.2.lock().unwrap().asked.len(), 1);
}

#[gpui_kit::test]
fn the_open_one_comes_back_and_a_column_one_offers_its_boards_issues(cx: &mut TestAppContext) {
    let memory = tracker();
    let column = Trigger::Column {
        board: "tasks".to_owned(),
        column: "doing".to_owned(),
    };
    let mut report = crew(column, Vec::new());
    report.problems = vec!["add at least one step".to_owned()];
    memory.2.lock().unwrap().report = Some(report);
    let mut app = App::open(&memory, cx);
    app.click("automations-row");
    app.click("automation-crew");
    app.click("crumb-board");
    assert!(app.shows("automation-crew"));
    app.click("automation-crew");
    app.click("run-automation");
    app.wait();
    app.close();
    assert_eq!(memory.2.lock().unwrap().asked, Vec::<AutomationOp>::new());
}

#[gpui_kit::test]
fn one_that_can_change_anything_is_confirmed_before_it_is_turned_on(cx: &mut TestAppContext) {
    let memory = tracker();
    let column = Trigger::Column {
        board: "tasks".to_owned(),
        column: "doing".to_owned(),
    };
    let report = crew(column, vec![agent(Access::RunCommands)]);
    memory.2.lock().unwrap().report = Some(report);
    open(&memory, cx, |app| {
        app.click("automation-on");
        app.click("cancel-turn-on");
        app.wait();
        app.click("automation-on");
        app.click("turn-on");
        app.wait();
    });
    let on = AutomationOp::Enable {
        auth: Auth::Owner,
        id: "crew".to_owned(),
        on: true,
    };
    assert_eq!(memory.2.lock().unwrap().asked, [on]);
}

#[gpui_kit::test]
fn a_question_is_answered_from_the_issue_it_is_about(cx: &mut TestAppContext) {
    let memory = tracker();
    memory.file("Fix the door");
    memory.2.lock().unwrap().runs = vec![run("b", RunState::Waiting)];
    let mut app = App::open(&memory, cx);
    app.click("card-MOR-1");
    app.click("yes-b");
    app.wait();
    app.close();
    let yes = AutomationOp::Answer {
        auth: Auth::Owner,
        run: "b".to_owned(),
        question: 3,
        yes: true,
    };
    assert_eq!(memory.2.lock().unwrap().asked, [yes]);
}

#[gpui_kit::test]
fn a_card_says_that_an_answer_is_waited_for(cx: &mut TestAppContext) {
    let memory = tracker();
    memory.file("Fix the door");
    memory.2.lock().unwrap().runs = vec![run("9", RunState::Waiting)];
    let mut app = App::open(&memory, cx);
    app.wait();
    assert!(app.shows("waiting-MOR-1"));
    // The list says it too.
    app.more(2);
    assert!(app.shows("row-MOR-1"));
    assert!(app.shows("waiting-MOR-1"));
    memory.2.lock().unwrap().runs.clear();
    app.wait();
    assert!(!app.shows("waiting-MOR-1"));
    app.close();
}

#[gpui_kit::test]
fn the_list_says_which_automation_waits(cx: &mut TestAppContext) {
    let memory = tracker();
    memory.2.lock().unwrap().report = Some(crew(Trigger::Manual, Vec::new()));
    memory.2.lock().unwrap().runs = vec![run("9", RunState::Waiting)];
    let mut app = App::open(&memory, cx);
    app.click("automations-row");
    app.wait();
    assert!(app.shows("automation-crew"));
    app.close();
}

#[gpui_kit::test]
fn a_card_says_that_an_agent_asked(cx: &mut TestAppContext) {
    let memory = tracker();
    memory.file("Fix the door");
    let request = Command::RequestToken {
        name: "fixer".to_owned(),
        target: "tasks".parse().unwrap(),
    };
    let Reply::Token(grant) = memory.send(request).unwrap() else {
        panic!("no token")
    };
    let comment = NewComment {
        body: "Paint it?".to_owned(),
        answers: vec!["Yes".to_owned()],
    };
    let asked = Write::Comment {
        issue: IssueKey(1),
        comment,
    };
    memory
        .send(Command::Write(Auth::Token(grant.token), asked))
        .unwrap();
    let mut app = App::open(&memory, cx);
    app.wait();
    assert!(app.shows("waiting-MOR-1"));
    app.close();
}
