//! Repositories, workspaces and the app's settings.

use std::path::Path;
use std::process::Command as Process;

use gpui_kit::TestAppContext;
use morgan_issues_model::{
    IssueDraft, ProjectColor, ProjectSetup, ProjectSummary, Read, Reply, Repo, Settings, Workspace,
    Write,
};

use crate::support::{App, Memory, tracker};

fn project(memory: &Memory) -> ProjectSummary {
    let Reply::Projects(mut projects) = memory.read(Read::Projects) else {
        panic!("no projects")
    };
    projects.remove(0)
}

fn workspaces(memory: &Memory) -> Vec<Workspace> {
    let Reply::Workspaces(workspaces) = memory.read(Read::Workspaces) else {
        panic!("no workspaces")
    };
    workspaces
}

fn git(dir: &Path, args: &[&str]) {
    let done = Process::new("git")
        .args(["-c", "user.name=test", "-c", "user.email=test@example.com"])
        .args(args)
        .current_dir(dir)
        .output()
        .unwrap();
    assert!(done.status.success(), "{args:?}: {done:?}");
}

fn web() -> Write {
    Write::CreateProject {
        name: "Web".to_owned(),
        color: ProjectColor::default(),
    }
}

#[gpui_kit::test]
fn settings_and_repositories_are_kept(cx: &mut TestAppContext) {
    let memory = tracker();
    memory.owner(web());
    let mut app = App::open(&memory, cx);

    app.click("app-settings");
    app.click("fetch-first");
    app.click("clone-main");
    app.click("bare-clones");
    let Reply::Settings(settings) = memory.read(Read::Settings) else {
        panic!("no settings")
    };
    assert!(!settings.fetch_first && settings.bare);

    app.click("project-web");
    app.click("add-repo");
    app.input("acme/site");
    app.confirm("confirm-repo");
    assert_eq!(project(&memory).setup.repos[0].name, "site");
    app.click("remove-repo-site");
    assert_eq!(project(&memory).setup.repos, []);
}

#[gpui_kit::test]
fn a_workspace_is_made_from_an_issue_and_run_from_the_project(cx: &mut TestAppContext) {
    let temp = tempfile::tempdir().unwrap();
    let origin = temp.path().join("site");
    std::fs::create_dir(&origin).unwrap();
    git(&origin, &["init", "-b", "main"]);
    git(&origin, &["commit", "--allow-empty", "-m", "start"]);
    let memory = tracker();
    memory.owner(web());
    let at = |name: &str| temp.path().join(name).to_string_lossy().into_owned();
    memory.owner(Write::SaveSettings(Settings {
        clone_dir: at("clones"),
        workspace_dir: at("work"),
        ..Settings::default()
    }));
    memory.owner(Write::ConfigureProject {
        project: "web".to_owned(),
        setup: ProjectSetup {
            repos: vec![Repo {
                name: String::new(),
                url: at("site"),
            }],
            up: "true".to_owned(),
            ..ProjectSetup::default()
        },
    });
    memory.owner(Write::CreateIssue(IssueDraft {
        board: Some("tasks".to_owned()),
        title: "Ship it".to_owned(),
        project: Some("web".to_owned()),
        parent: None,
        ..IssueDraft::default()
    }));
    let mut app = App::open(&memory, cx);

    app.click("card-MOR-1");
    app.click("new-workspace");
    assert_eq!(workspaces(&memory)[0].name, "mor-1");

    app.click("project-web");
    app.click("start-mor-1");
    assert!(workspaces(&memory)[0].running);
    app.click("stop-mor-1");
    assert!(!workspaces(&memory)[0].running);
    app.click("remove-workspace-mor-1");
    assert_eq!(workspaces(&memory), []);

    app.click("new-named-workspace");
    app.input("spike");
    app.confirm("confirm-workspace");
    assert_eq!(workspaces(&memory)[0].name, "spike");
}
