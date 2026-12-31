//! What the window builds, kept as a file.

use morgan_issues_model::{Auth, Automation, AutomationOp, AutomationReport, Reply, Step, Trigger};

use crate::runs::Fixture;

fn built(name: &str, steps: Vec<Step>) -> Automation {
    Automation {
        name: name.to_owned(),
        enabled: true,
        when: Trigger::Column {
            board: "tasks".to_owned(),
            column: "todo".to_owned(),
        },
        steps,
    }
}

fn save(fixture: &Fixture, auth: Auth, id: Option<&str>, automation: Automation) -> Reply {
    fixture.runner.answer(&AutomationOp::Save {
        auth,
        id: id.map(str::to_owned),
        automation: Box::new(automation),
    })
}

fn kept(fixture: &Fixture, id: Option<&str>, automation: Automation) -> AutomationReport {
    let reply = save(fixture, Auth::Owner, id, automation);
    assert!(matches!(reply, Reply::Automation(_)), "{reply:?}");
    if let Reply::Automation(report) = reply {
        return *report;
    }
    AutomationReport {
        id: String::new(),
        yaml: String::new(),
        changed: false,
        comments: false,
        automation: None,
        problems: Vec::new(),
    }
}

fn on(fixture: &Fixture, id: &str) {
    let op = AutomationOp::Enable {
        auth: Auth::Owner,
        id: id.to_owned(),
        on: true,
    };
    let reply = fixture.runner.answer(&op);
    assert!(matches!(reply, Reply::Done(_)), "{reply:?}");
}

fn enabled(report: &AutomationReport) -> bool {
    report.automation.as_ref().is_some_and(|one| one.enabled)
}

#[test]
fn a_new_one_is_named_after_its_name_and_starts_off() {
    let fixture = Fixture::new();
    let first = kept(&fixture, None, built("Review crew!", Vec::new()));
    assert_eq!(first.id, "review-crew");
    assert!(!enabled(&first));
    assert_eq!(first.problems, ["add at least one step"]);
    let second = kept(&fixture, None, built("Review crew", Vec::new()));
    assert_eq!(second.id, "review-crew-2");
    assert_eq!(
        kept(&fixture, None, built("é", Vec::new())).id,
        "automation"
    );
}

#[test]
fn only_the_owner_saves_and_only_what_has_a_name() {
    let fixture = Fixture::new();
    let agent = Auth::Token("x".to_owned());
    for (auth, id, name) in [
        (agent, None, "One"),
        (Auth::Owner, None, "  "),
        (Auth::Owner, Some("gone"), "One"),
    ] {
        let reply = save(&fixture, auth, id, built(name, Vec::new()));
        assert!(matches!(reply, Reply::Failed(_)), "{reply:?}");
    }
}

#[test]
fn one_that_can_do_anything_is_turned_off_by_a_change() {
    let fixture = Fixture::new();
    let said = vec![Step::Comment("hi".to_owned())];
    let id = kept(&fixture, None, built("Say", said)).id;
    on(&fixture, &id);
    let more = vec![Step::Comment("hello".to_owned())];
    assert!(enabled(&kept(&fixture, Some(&id), built("Say", more))));
    let run = vec![Step::Run("ls".to_owned())];
    assert!(!enabled(&kept(
        &fixture,
        Some(&id),
        built("Say", run.clone())
    )));
    on(&fixture, &id);
    assert!(enabled(&kept(&fixture, Some(&id), built("Said", run))));
    let other = vec![Step::Run("rm x".to_owned())];
    assert!(!enabled(&kept(&fixture, Some(&id), built("Said", other))));
}
