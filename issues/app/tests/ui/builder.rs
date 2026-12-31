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

fn comment(text: &str) -> Step {
    Step::Comment(text.to_owned())
}

/// The window on the automation "crew", with these steps.
fn opened<'a>(memory: &Arc<Memory>, cx: &'a mut TestAppContext, steps: Vec<Step>) -> App<'a> {
    memory.2.lock().unwrap().report = Some(crew(Trigger::Manual, steps));
    let mut app = App::open(memory, cx);
    app.click("automations-row");
    app.click("automation-crew");
    app
}

/// The file changed by someone else while the window was open.
fn written_outside(memory: &Arc<Memory>, app: &mut App<'_>, steps: Vec<Step>) {
    memory.2.lock().unwrap().report = Some(crew(Trigger::Manual, steps));
    app.wait();
}

fn add_comment(app: &mut App<'_>, text: &str) {
    app.click("add-");
    app.keys("down down down down down down enter");
    app.click("step-text");
    app.input(text);
    app.click("keep-step");
    app.wait();
}

#[gpui_kit::test]
fn a_removal_is_undone_only_while_nothing_changed_since(cx: &mut TestAppContext) {
    let memory = tracker();
    let mut app = opened(&memory, cx, vec![comment("one"), comment("two")]);
    app.click("remove-0");
    app.wait();
    assert!(app.shows("undo-remove"));
    add_comment(&mut app, "three");
    assert!(!app.shows("undo-remove"));
    assert_eq!(saved(&memory).steps, [comment("two"), comment("three")]);

    app.click("remove-0");
    app.wait();
    written_outside(&memory, &mut app, vec![comment("theirs")]);
    assert!(!app.shows("undo-remove"));
    app.close();
}

#[gpui_kit::test]
fn a_dialog_does_not_write_over_what_changed_meanwhile(cx: &mut TestAppContext) {
    let memory = tracker();
    let mut app = opened(&memory, cx, vec![comment("one")]);
    app.click("step-0");
    app.click("step-text");
    app.input("!");
    written_outside(&memory, &mut app, vec![comment("first"), comment("one")]);
    app.click("keep-step");
    app.wait();
    assert!(app.shows("keep-step"), "the text is still there to copy");
    assert_eq!(memory.2.lock().unwrap().asked, Vec::<AutomationOp>::new());
    // Escape and a click outside keep it too.
    app.keys("escape");
    assert!(app.shows("keep-step"));
    app.close();
}

#[gpui_kit::test]
fn a_new_name_goes_on_what_is_there_now(cx: &mut TestAppContext) {
    let memory = tracker();
    let mut app = opened(&memory, cx, vec![comment("one")]);
    app.click("rename-automation");
    app.input("!");
    written_outside(&memory, &mut app, vec![comment("theirs")]);
    app.click("keep-name");
    app.wait();
    assert!(saved(&memory).name.contains('!'));
    assert_eq!(saved(&memory).steps, [comment("theirs")]);
    app.close();
}

#[gpui_kit::test]
fn comments_in_the_file_are_not_lost_without_asking(cx: &mut TestAppContext) {
    let memory = tracker();
    let mut app = opened(&memory, cx, vec![comment("one")]);
    let mut report = crew(Trigger::Manual, vec![comment("one")]);
    report.comments = true;
    memory.2.lock().unwrap().report = Some(report);
    app.wait();
    app.click("remove-0");
    app.click("keep-comments");
    app.wait();
    assert_eq!(memory.2.lock().unwrap().asked, Vec::<AutomationOp>::new());

    app.click("remove-0");
    app.wait();
    app.click("lose-comments");
    app.wait();
    assert_eq!(saved(&memory).steps, Vec::<Step>::new());
    app.close();
}

#[gpui_kit::test]
fn an_automation_is_deleted_after_asking(cx: &mut TestAppContext) {
    let memory = tracker();
    let mut app = opened(&memory, cx, vec![comment("one")]);
    app.click("more");
    app.keys("down enter");
    app.wait();
    app.click("delete-automation");
    app.wait();
    let asked = memory.2.lock().unwrap().asked.clone();
    assert!(matches!(asked.as_slice(), [AutomationOp::Remove { id, .. }] if id == "crew"));
    app.close();
}

/// The file of the open automation gained comments.
fn commented(memory: &Arc<Memory>, app: &mut App<'_>) {
    let mut report = crew(Trigger::Manual, vec![comment("one")]);
    report.comments = true;
    memory.2.lock().unwrap().report = Some(report);
    app.wait();
}

#[gpui_kit::test]
fn a_form_says_that_comments_go_and_keeps_what_was_typed(cx: &mut TestAppContext) {
    let memory = tracker();
    let mut app = opened(&memory, cx, vec![comment("one")]);
    // Comments that appear while the form is open are said before anything is saved.
    app.click("step-0");
    app.click("step-text");
    app.input("!");
    commented(&memory, &mut app);
    app.click("keep-step");
    app.wait();
    assert_eq!(memory.2.lock().unwrap().asked, Vec::<AutomationOp>::new());
    assert!(app.shows("keep-step"), "the text is still there");
    app.click("keep-step");
    app.wait();
    assert!(!app.shows("keep-step"));
    let kept = saved(&memory).steps;
    assert!(matches!(kept.as_slice(), [Step::Comment(text)] if text.contains('!')));
    app.close();
}

#[gpui_kit::test]
fn comments_are_not_removed_over_a_file_that_changed(cx: &mut TestAppContext) {
    let memory = tracker();
    let mut app = opened(&memory, cx, vec![comment("one")]);
    commented(&memory, &mut app);
    app.click("remove-0");
    written_outside(&memory, &mut app, vec![comment("theirs")]);
    app.click("lose-comments");
    app.wait();
    assert_eq!(memory.2.lock().unwrap().asked, Vec::<AutomationOp>::new());
    app.close();
}
