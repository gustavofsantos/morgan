//! What saving from the window keeps and loses, and deleting.

use morgan_issues_automation::FOLDER;
use morgan_issues_model::{Auth, Automation, AutomationOp, ErrorCode, Reply, Step, Trigger};

use crate::runs::Fixture;

fn built(name: &str, steps: Vec<Step>) -> Automation {
    Automation {
        name: name.to_owned(),
        enabled: false,
        when: Trigger::Manual,
        steps,
    }
}

fn remove(fixture: &Fixture, auth: Auth, id: &str) -> Reply {
    fixture.runner.answer(&AutomationOp::Remove {
        auth,
        id: id.to_owned(),
    })
}

fn refused(reply: &Reply, code: ErrorCode) {
    assert!(
        matches!(reply, Reply::Failed(failure) if failure.code == code),
        "{reply:?}"
    );
}

fn show(fixture: &Fixture, id: &str) -> (bool, bool) {
    let reply = fixture.runner.answer(&AutomationOp::Show(id.to_owned()));
    let Reply::Automation(report) = reply else {
        panic!("{reply:?}")
    };
    let on = report.automation.is_some_and(|one| one.enabled);
    (on, report.comments)
}

#[test]
fn only_the_owner_deletes_and_not_what_is_running() {
    let fixture = Fixture::new();
    fixture.keep(
        "sleep",
        "name: Sleep\nwhen: manual\nsteps:\n  - run: sleep 5\n",
    );
    refused(
        &remove(&fixture, Auth::Token("x".to_owned()), "sleep"),
        ErrorCode::Denied,
    );
    let run = fixture.start("sleep", None);
    refused(&remove(&fixture, Auth::Owner, "sleep"), ErrorCode::Held);
    let stop = AutomationOp::Stop {
        auth: Auth::Owner,
        run: run.clone(),
    };
    assert!(matches!(fixture.runner.answer(&stop), Reply::Done(_)));
    fixture.until_done(&run);
    let file = fixture.dir.path().join(FOLDER).join("sleep.yaml");
    assert!(file.exists());
    let reply = remove(&fixture, Auth::Owner, "sleep");
    assert!(matches!(reply, Reply::Done(_)), "{reply:?}");
    assert!(!file.exists());
    for id in ["sleep", "../sleep"] {
        refused(&remove(&fixture, Auth::Owner, id), ErrorCode::NotFound);
    }
}

#[test]
fn one_turned_on_stays_on_while_a_step_is_still_empty() {
    let fixture = Fixture::new();
    let save = |id: Option<&str>, steps| {
        fixture.runner.answer(&AutomationOp::Save {
            auth: Auth::Owner,
            id: id.map(str::to_owned),
            automation: Box::new(built("Say", steps)),
        })
    };
    let said = Step::Comment("hi".to_owned());
    save(None, vec![said.clone()]);
    let on = AutomationOp::Enable {
        auth: Auth::Owner,
        id: "say".to_owned(),
        on: true,
    };
    assert!(matches!(fixture.runner.answer(&on), Reply::Done(_)));
    save(Some("say"), vec![said, Step::Parallel(Vec::new())]);
    assert!(show(&fixture, "say").0);
}

#[test]
fn an_id_is_not_taken_from_a_file_that_differs_only_in_case() {
    let fixture = Fixture::new();
    fixture.keep("Say", "name: Say\n");
    let reply = fixture.runner.answer(&AutomationOp::Save {
        auth: Auth::Owner,
        id: None,
        automation: Box::new(built("Say", Vec::new())),
    });
    assert!(
        matches!(&reply, Reply::Automation(report) if report.id == "say-2"),
        "{reply:?}"
    );
}

#[test]
fn a_file_says_whether_it_has_comments() {
    let fixture = Fixture::new();
    let with = [
        "# why\nname: One\n",
        "name: One # why\n",
        "name: It's one # why\n",
        "steps:\n  - run: |\n      ls\n  # why\n",
    ];
    let without = [
        "name: One\n",
        "name: \"a # b\"\n",
        "name: 'a # b'\n",
        "name: \"a \\\" # b\"\n",
        "name: C#\n",
        "steps:\n  - run: |\n      # in the script\n\n      ls\n",
        "prompt: >-\n  # part of the text\n",
    ];
    for (texts, comments) in [(with.as_slice(), true), (without.as_slice(), false)] {
        for text in texts {
            fixture.keep("one", text);
            assert_eq!(show(&fixture, "one").1, comments, "{text}");
        }
    }
}

#[test]
fn a_file_named_badly_is_deleted_under_the_name_it_is_listed_by() {
    let fixture = Fixture::new();
    fixture.keep("Review crew", "name: One\n");
    let reply = remove(&fixture, Auth::Owner, "Review crew.yaml");
    assert!(matches!(reply, Reply::Done(_)), "{reply:?}");
    let file = fixture.dir.path().join(FOLDER).join("Review crew.yaml");
    assert!(!file.exists());
}
