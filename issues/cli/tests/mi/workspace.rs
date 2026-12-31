//! An agent getting a folder to work in, through `mi` and the daemon.

use std::path::Path;
use std::process::Command;

use morgan_issues_client::Client;
use morgan_issues_model::{Auth, ProjectColor, ProjectSetup, Repo, Settings, Write};

use crate::support::Mi;

pub(crate) fn owner(mi: &Mi, write: Write) {
    let program = Path::new(env!("CARGO_BIN_EXE_mi"));
    let mut client = Client::connect(mi.dir(), program).unwrap();
    client
        .send(morgan_issues_model::Command::Write(Auth::Owner, write))
        .unwrap();
}

pub(crate) fn repository(at: &Path) {
    std::fs::create_dir(at).unwrap();
    let identity = ["-c", "user.name=test", "-c", "user.email=test@example.com"];
    for args in [
        &["init", "-b", "main"][..],
        &["commit", "--allow-empty", "-m", "start"],
    ] {
        let done = Command::new("git")
            .args(identity)
            .args(args)
            .current_dir(at)
            .output()
            .unwrap();
        assert!(done.status.success(), "{done:?}");
    }
}

#[test]
fn an_agent_makes_starts_and_removes_the_workspace_of_its_issue() {
    let mi = Mi::new();
    let at = |name: &str| mi.dir().join(name).to_string_lossy().into_owned();
    repository(&mi.dir().join("site"));
    let project = Write::CreateProject {
        name: "Web".to_owned(),
        color: ProjectColor::default(),
    };
    owner(&mi, project);
    owner(
        &mi,
        Write::SaveSettings(Settings {
            clone_dir: at("clones"),
            workspace_dir: at("work"),
            ..Settings::default()
        }),
    );
    let setup = ProjectSetup {
        repos: vec![Repo {
            name: String::new(),
            url: at("site"),
        }],
        up: "true".to_owned(),
        ..ProjectSetup::default()
    };
    owner(
        &mi,
        Write::ConfigureProject {
            project: "web".to_owned(),
            setup,
        },
    );
    assert!(mi.ok(&["project", "list"]).contains("site"));
    let token = mi.token("builder", "tasks");
    mi.ok(&[
        "issue",
        "create",
        "--token",
        &token,
        "--title",
        "Fix",
        "--project",
        "web",
    ]);

    let refused = mi.refused(&["workspace", "new", "--issue", "MOR-1"]);
    assert!(refused.contains("needs a token"), "{refused}");
    let made = mi.ok(&["workspace", "new", "--issue", "MOR-1", "--token", &token]);
    assert!(made.contains("mi/mor-1"), "{made}");
    assert!(mi.ok(&["workspace", "list"]).contains("mor-1"));
    mi.ok(&["workspace", "up", "mor-1", "--token", &token]);
    assert!(mi.ok(&["workspace", "show", "mor-1"]).contains("running"));
    mi.ok(&["workspace", "down", "mor-1", "--token", &token]);
    mi.ok(&["workspace", "remove", "mor-1", "--token", &token]);
    assert!(!mi.dir().join("work/web/mor-1").exists());
}
