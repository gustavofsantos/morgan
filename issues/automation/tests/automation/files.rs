use std::fs;

use morgan_issues_automation::FOLDER;
use morgan_issues_model::{AutomationOp, ErrorCode, Reply};

use crate::runs::Fixture;
use crate::support::REVIEW;

#[test]
fn the_files_of_the_folder_are_listed_broken_ones_too() {
    let fixture = Fixture::new();
    let ask = |op| fixture.runner.answer(&op);
    assert_eq!(ask(AutomationOp::List), Reply::Automations(Vec::new()));
    let folder = fixture.dir.path().join(FOLDER);
    fs::write(folder.join("review.yaml"), REVIEW).unwrap();
    fs::write(folder.join("broken.yaml"), "name: [").unwrap();
    fs::write(folder.join("notes.txt"), "not one").unwrap();
    fs::write(folder.join("Review crew.yaml"), REVIEW).unwrap();
    fs::write(folder.join("old.yml"), REVIEW).unwrap();
    fs::write(folder.join("huge.yaml"), "#".repeat(70_000)).unwrap();
    let Reply::Automations(all) = ask(AutomationOp::List) else {
        panic!("no list")
    };
    let listed: Vec<_> = all
        .iter()
        .map(|one| (one.id.as_str(), one.name.as_str(), one.problems))
        .collect();
    assert_eq!(
        listed,
        [
            ("Review crew.yaml", "Review crew.yaml", 1),
            ("broken", "broken", 1),
            ("huge", "huge", 1),
            ("old.yml", "old.yml", 1),
            ("review", "Review crew", 0),
        ]
    );
    let Reply::Automation(shown) = ask(AutomationOp::Show("review".into())) else {
        panic!("not shown")
    };
    assert_eq!(shown.yaml, REVIEW);
    assert_eq!(shown.problems, Vec::<String>::new());
    for id in ["none", "../review"] {
        let Reply::Failed(failure) = ask(AutomationOp::Show(id.into())) else {
            panic!("shown: {id}")
        };
        assert_eq!(failure.code, ErrorCode::NotFound, "{id}");
    }
    // One that is there and cannot be read says why.
    for (id, why) in [("huge", "too large"), ("old.yml", "rename it")] {
        let Reply::Automation(shown) = ask(AutomationOp::Show(id.into())) else {
            panic!("not shown: {id}")
        };
        assert!(shown.problems[0].contains(why), "{:?}", shown.problems);
    }
}

#[test]
fn a_text_is_checked_without_being_kept() {
    let fixture = Fixture::new();
    let check = |yaml: &str| fixture.runner.answer(&AutomationOp::Check(yaml.into()));
    let Reply::Automation(report) = check("name: x") else {
        panic!("no report")
    };
    assert!(report.automation.is_none());
    assert_eq!(report.problems.len(), 1);
    // As long as it could not be kept, it is not ready.
    assert!(matches!(check(&"#".repeat(70_000)), Reply::Failed(_)));
}
