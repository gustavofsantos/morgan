//! What is too long or too old is cut, not left to fail.

use std::fs;

use morgan_issues_model::{AutomationRun, BODY_MAX, RunQuestion, RunState};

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

#[test]
fn a_run_not_over_is_listed_however_old_and_asks_nothing_once_interrupted() {
    let mut fixture = Fixture::new();
    let runs = fixture.dir.path().join("automations/runs");
    fs::create_dir_all(&runs).unwrap();
    for number in 0..60 {
        let waiting = number == 0;
        let run = AutomationRun {
            id: format!("old-{number}"),
            automation: "one".to_owned(),
            name: "One".to_owned(),
            issue: Some(ISSUE),
            started_at: number,
            ended_at: (!waiting).then_some(number),
            state: if waiting {
                RunState::Waiting
            } else {
                RunState::Done
            },
            error: String::new(),
            steps: Vec::new(),
            question: waiting.then(|| RunQuestion {
                number: 1,
                text: "Ship?".to_owned(),
            }),
        };
        let text = serde_json::to_string(&run).unwrap();
        fs::write(runs.join(format!("old-{number}.json")), text).unwrap();
    }
    let listed = fixture.runs();
    assert_eq!(listed.len(), 51);
    assert!(listed.iter().any(|run| run.id == "old-0"));
    // The daemon that was asking is gone.
    fixture.rebuild();
    let listed = fixture.runs();
    assert_eq!(listed.len(), 50);
    let kept = fs::read_to_string(runs.join("old-0.json")).unwrap();
    assert!(kept.contains("\"question\": null"), "{kept}");
}
