//! Automations listed, checked and planned through `mi`, and run by the daemon as the window asks.

use std::fs;
use std::thread;
use std::time::{Duration, Instant};

use morgan_issues_model::{
    Auth, AutomationOp, Command, IssueKey, ProjectColor, ProjectSetup, Reply, Repo, Settings, Write,
};

use crate::support::Mi;
use crate::workspace::{owner, repository};

/// The stand-in for `claude` of the automation crate's tests.
const AGENT: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../automation/tests/fixtures/agent.sh"
);

/// A project with a repository that prepares a workspace with `setup`, and MOR-1 about it. Gives
/// the token of the agent that made the issue and still holds it.
pub(crate) fn an_issue_with_code(mi: &Mi, script: &str) -> String {
    let at = |name: &str| mi.dir().join(name).to_string_lossy().into_owned();
    repository(&mi.dir().join("site"));
    let project = Write::CreateProject {
        name: "Web".to_owned(),
        color: ProjectColor::default(),
    };
    owner(mi, project);
    let settings = Settings {
        clone_dir: at("clones"),
        workspace_dir: at("work"),
        ..Settings::default()
    };
    owner(mi, Write::SaveSettings(settings));
    let repo = Repo {
        name: String::new(),
        url: at("site"),
    };
    let setup = ProjectSetup {
        repos: vec![repo],
        setup: script.to_owned(),
        ..ProjectSetup::default()
    };
    let configure = Write::ConfigureProject {
        project: "web".to_owned(),
        setup,
    };
    owner(mi, configure);
    let token = mi.token("builder", "tasks");
    let create = ["issue", "create", "--token", &token, "--title", "Fix"];
    mi.ok(&[create.as_slice(), &["--project", "web"]].concat());
    token
}

#[test]
fn a_run_works_in_the_issues_workspace_and_writes_under_its_name() {
    let mi = Mi::new();
    // The daemon starts with the first command, and keeps what it was told then.
    let started = mi
        .command(&["board", "list"])
        .env("MORGAN_ISSUES_CLAUDE", AGENT)
        .output()
        .unwrap();
    assert!(started.status.success());
    let token = an_issue_with_code(&mi, "");
    mi.ok(&["token", "release", &token]);
    let folder = mi.dir().join("automations");
    fs::create_dir(&folder).unwrap();
    let yaml = "name: Finish\nwhen: manual\nsteps:\n  - agent: { name: Look, prompt: read it }\n  - comment: \"{Look}\"\n  - file: { board: tasks, title: Follow up }\n  - move: doing\n";
    fs::write(folder.join("finish.yaml"), yaml).unwrap();

    let plan = mi.ok(&["automation", "plan", "finish", "--issue", "MOR-1"]);
    assert!(plan.contains("Move MOR-1 to Doing"), "{plan}");
    assert_eq!(mi.ok(&["automation", "runs"]).trim(), "no runs");

    let run = AutomationOp::Run {
        auth: Auth::Owner,
        id: "finish".to_owned(),
        issue: Some(IssueKey(1)),
    };
    let reply = mi.send(Command::Automation(run));
    assert!(matches!(reply, Reply::Run(_)), "{reply:?}");
    let began = Instant::now();
    let runs = loop {
        let runs = mi.ok(&["automation", "runs", "finish"]);
        if !runs.contains(": running") {
            break runs;
        }
        assert!(began.elapsed() < Duration::from_secs(30), "{runs}");
        thread::sleep(Duration::from_millis(50));
    };
    assert!(runs.contains("Finish on MOR-1: done"), "{runs}");
    let issue = mi.ok(&["issue", "show", "MOR-1"]);
    assert!(issue.contains("answered: read it"), "{issue}");
    assert!(issue.contains("Finish"), "{issue}");
    assert!(mi.ok(&["issue", "search", "Follow up"]).contains("MOR-2"));
    // It worked in the issue's workspace, made for it.
    assert!(mi.ok(&["workspace", "list"]).contains("mor-1"));
    assert!(mi.dir().join("work/web/mor-1/calls.log").exists());
}

#[test]
fn an_automation_is_checked_listed_and_shown() {
    let mi = Mi::new();
    assert!(mi.ok(&["automation", "list"]).contains("no automations"));
    let folder = mi.dir().join("automations");
    fs::create_dir(&folder).unwrap();
    let file = folder.join("finish.yaml");
    let yaml = "name: Finish\nwhen:\n  column: { board: tasks, column: done }\nsteps:\n  - comment: Done.\n";
    fs::write(&file, yaml).unwrap();
    let path = file.to_str().unwrap();
    assert!(
        mi.ok(&["automation", "check", path])
            .contains("Ready to run")
    );
    let listed = mi.ok(&["automation", "list"]);
    assert!(
        listed.contains("finish (Finish): off when an issue enters tasks/done"),
        "{listed}"
    );
    assert!(mi.ok(&["automation", "show", "finish"]).contains("Done."));

    fs::write(&file, yaml.replace("done }", "nowhere }")).unwrap();
    let wrong = mi.refused(&["automation", "check", path]);
    assert!(wrong.contains("has no column `nowhere`"), "{wrong}");
    assert!(mi.ok(&["automation", "list"]).contains("1 problem"));

    for line in [
        ["automation", "show", "none"],
        ["automation", "check", "none"],
    ] {
        let (ok, text) = mi.run(&line);
        assert!(!ok, "{text}");
    }
}

#[test]
fn a_move_to_the_column_starts_the_automation_that_waits_for_it() {
    let mi = Mi::new();
    let folder = mi.dir().join("automations");
    fs::create_dir(&folder).unwrap();
    let yaml = "name: Arrive\nwhen:\n  column: { board: tasks, column: doing }\nsteps:\n  - comment: Here.\n";
    fs::write(folder.join("arrive.yaml"), yaml).unwrap();
    let on = AutomationOp::Enable {
        auth: Auth::Owner,
        id: "arrive".to_owned(),
        on: true,
    };
    let reply = mi.send(Command::Automation(on));
    assert!(matches!(reply, Reply::Done(_)), "{reply:?}");
    let token = mi.token("builder", "tasks");
    mi.ok(&["issue", "create", "--token", &token, "--title", "One"]);
    mi.ok(&["issue", "move", "MOR-1", "doing", "--token", &token]);
    mi.ok(&["token", "release", &token]);
    let began = Instant::now();
    loop {
        let issue = mi.ok(&["issue", "show", "MOR-1"]);
        if issue.contains("Here.") {
            break;
        }
        assert!(began.elapsed() < Duration::from_secs(30), "{issue}");
        thread::sleep(Duration::from_millis(50));
    }
}
