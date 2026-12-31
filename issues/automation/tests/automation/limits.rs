//! What is too long or too old is cut, not left to fail.

use std::fs;

use morgan_issues_model::{AutomationRun, BODY_MAX, RunState};

use crate::runs::Fixture;
use crate::tracker::ISSUE;

#[test]
fn a_long_answer_is_commented_with_both_its_ends() {
    let fixture = Fixture::new();
    let yaml = format!(
        "name: Long\nwhen: manual\nsteps:\n  - agent: {{ name: One, prompt: \"first {} last\" }}\n  - comment: \"{{One}}\"\n",
        "x".repeat(40_000)
    );
    fixture.keep("long", &yaml);
    let id = fixture.start("long", Some(ISSUE));
    let run = fixture.until(&id, RunState::Done);
    let body = &run.steps[1].output;
    assert_eq!(body.chars().count(), BODY_MAX);
    assert!(body.starts_with("answered: first"));
    assert!(body.ends_with("x last"));
    assert!(body.contains("[… cut …]"));
}

#[test]
fn only_the_latest_runs_are_kept() {
    let fixture = Fixture::new();
    let runs = fixture.dir.path().join("automations/runs");
    fs::create_dir_all(runs.join("old-0")).unwrap();
    for number in 0..200 {
        let old = AutomationRun {
            id: format!("old-{number}"),
            automation: "one".to_owned(),
            name: "One".to_owned(),
            issue: None,
            started_at: number,
            ended_at: Some(number),
            state: RunState::Done,
            error: String::new(),
            steps: Vec::new(),
            question: None,
        };
        let text = serde_json::to_string(&old).unwrap();
        fs::write(runs.join(format!("old-{number}.json")), text).unwrap();
    }
    fixture.keep(
        "one",
        "name: One\nwhen: manual\nsteps:\n  - run: \"true\"\n",
    );
    let id = fixture.start("one", None);
    fixture.until(&id, RunState::Done);
    assert!(!runs.join("old-0.json").exists() && !runs.join("old-0").exists());
    assert!(runs.join("old-1.json").exists());
}
