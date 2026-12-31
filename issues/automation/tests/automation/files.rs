use std::fs;

use morgan_issues_automation::{FOLDER, answer};
use morgan_issues_model::{AutomationOp, ErrorCode, Reply};

use crate::support::{REVIEW, boards};

#[test]
fn the_files_of_the_folder_are_listed_broken_ones_too() {
    let dir = tempfile::tempdir().unwrap();
    let ask = |op| answer(dir.path(), &op, &boards());
    assert_eq!(ask(AutomationOp::List), Reply::Automations(Vec::new()));
    let folder = dir.path().join(FOLDER);
    fs::create_dir(&folder).unwrap();
    fs::write(folder.join("review.yaml"), REVIEW).unwrap();
    fs::write(folder.join("broken.yaml"), "name: [").unwrap();
    fs::write(folder.join("notes.txt"), "not one").unwrap();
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
            ("broken", "broken", 1),
            ("huge", "huge", 1),
            ("review", "Review crew", 0),
        ]
    );
    let Reply::Automation(shown) = ask(AutomationOp::Show("review".into())) else {
        panic!("not shown")
    };
    assert_eq!(shown.yaml, REVIEW);
    assert_eq!(shown.problems, Vec::<String>::new());
    for (id, code) in [
        ("none", ErrorCode::NotFound),
        ("../review", ErrorCode::NotFound),
        ("huge", ErrorCode::Internal),
    ] {
        let Reply::Failed(failure) = ask(AutomationOp::Show(id.into())) else {
            panic!("shown: {id}")
        };
        assert_eq!(failure.code, code, "{id}");
    }
}

#[test]
fn a_text_is_checked_without_being_kept() {
    let dir = tempfile::tempdir().unwrap();
    let check = |yaml: &str| answer(dir.path(), &AutomationOp::Check(yaml.into()), &boards());
    let Reply::Automation(report) = check("name: x") else {
        panic!("no report")
    };
    assert!(report.automation.is_none());
    assert_eq!(report.problems.len(), 1);
}
