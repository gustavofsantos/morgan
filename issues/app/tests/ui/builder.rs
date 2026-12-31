//! An automation built and changed by clicking.

use std::sync::Arc;

use gpui_kit::TestAppContext;
use morgan_issues_model::{Access, Automation, AutomationOp, Step, Trigger, Weekday};

use crate::canned::{agent, crew};
use crate::support::{App, Memory, tracker};

/// What was last saved.
fn saved(memory: &Arc<Memory>) -> Automation {
    let asked = memory.2.lock().unwrap().asked.clone();
    let mut saves = asked.into_iter().rev().filter_map(|op| {
        if let AutomationOp::Save { automation, .. } = op {
            Some(*automation)
        } else {
            None
        }
    });
    saves.next().unwrap()
}

#[gpui_kit::test]
fn a_new_one_is_created_and_given_steps(cx: &mut TestAppContext) {
    let memory = tracker();
    memory.file("Fix the door");
    let mut app = App::open(&memory, cx);
    app.click("automations-row");
    app.click("new-automation");
    app.input("Say hello");
    app.click("keep-name");
    app.wait();
    assert!(app.shows("rename-automation"));

    // A comment.
    app.click("add-");
    app.keys("down down down down down down enter");
    app.click("keep-step");
    app.click("step-text");
    app.input("Hello");
    app.click("keep-step");
    app.wait();
    assert_eq!(saved(&memory).steps, [Step::Comment("Hello".to_owned())]);

    // A group, with a command inside it.
    app.click("add-");
    app.keys("down down enter");
    app.wait();
    app.click("add-1t");
    app.keys("up enter");
    app.click("step-text");
    app.input("ls");
    app.click("keep-step");
    app.wait();
    let group = Step::Parallel(vec![Step::Run("ls".to_owned())]);
    assert_eq!(saved(&memory).steps[1], group);

    app.click("remove-0");
    app.wait();
    assert_eq!(saved(&memory).steps, [group]);
    app.click("undo-remove");
    app.wait();
    assert_eq!(saved(&memory).steps.len(), 2);

    app.click("rename-automation");
    app.input("!");
    app.click("keep-name");
    app.wait();
    assert!(saved(&memory).name.contains('!'));
    app.close();
}

#[gpui_kit::test]
fn what_starts_it_is_chosen_and_an_agent_is_limited(cx: &mut TestAppContext) {
    let memory = tracker();
    memory.file("Fix the door");
    let report = crew(Trigger::Manual, vec![agent(Access::RunCommands)]);
    memory.2.lock().unwrap().report = Some(report);
    let mut app = App::open(&memory, cx);
    app.click("automations-row");
    app.click("automation-crew");

    app.click("limit-Look");
    app.wait();
    assert_eq!(saved(&memory).steps, [agent(Access::ReadCode)]);

    app.click("automation-starts");
    app.click("starts-schedule");
    app.click("day-fri");
    app.click("day-mon");
    app.click("day-mon");
    app.click("keep-trigger");
    app.click("when-at");
    app.input("16:00");
    app.click("keep-trigger");
    app.wait();
    let schedule = Trigger::Schedule {
        days: vec![Weekday::Fri],
        at: "16:00".to_owned(),
    };
    assert_eq!(saved(&memory).when, schedule);

    app.click("automation-starts");
    app.click("starts-column");
    app.click("when-board");
    app.keys("down enter");
    app.click("when-column");
    app.keys("down enter");
    app.click("keep-trigger");
    app.wait();
    assert!(matches!(saved(&memory).when, Trigger::Column { .. }));

    app.click("preview-issue");
    app.keys("down enter");
    app.wait();
    app.close();
}
