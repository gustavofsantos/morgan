//! Real git over repositories in a temporary folder.
#![expect(
    clippy::unwrap_used,
    clippy::panic,
    reason = "test helpers fail by panicking"
)]

mod support;

use std::fs;
use std::thread;
use std::time::Duration;

use morgan_issues_model::{Auth, ProjectSetup, Reply, WorkspaceOp};

use support::{Fixture, git, new_workspace};

#[test]
fn a_workspace_is_made_run_and_removed_once_all_is_pushed() {
    let fixture = Fixture::new(&ProjectSetup {
        setup: "echo \"$MI_WORKSPACE $MI_PORT_BASE\"".to_owned(),
        up: "true".to_owned(),
        down: "true".to_owned(),
        ..ProjectSetup::default()
    });
    let made = fixture.owner(&new_workspace());
    assert_eq!(made.workspace.name, "mor-1");
    let root = fixture.dir.path().join("work/web/mor-1");
    let tree = root.join("app");
    assert_eq!(git(&tree, &["branch", "--show-current"]), "mi/mor-1");
    assert_eq!(fs::read_to_string(root.join("AGENTS.md")).unwrap(), "notes");
    let log = fs::read_to_string(root.join(".mi/setup.log")).unwrap();
    assert_eq!(log.trim(), "mor-1 20000");

    let started = fixture.owner(&WorkspaceOp::Start("mor-1".to_owned()));
    assert!(started.workspace.running);

    fs::write(tree.join("new.txt"), "work").unwrap();
    let refusal = fixture.refused(&WorkspaceOp::Remove("mor-1".to_owned()));
    assert!(refusal.contains("changes not committed"), "{refusal}");
    git(&tree, &["add", "."]);
    git(&tree, &["commit", "-m", "work"]);
    let shown = fixture.owner(&WorkspaceOp::Show("mor-1".to_owned()));
    assert_eq!(shown.changes, ["app: 1 commits not pushed"]);
    git(&tree, &["push", "origin", "mi/mor-1"]);

    let removed = fixture.owner(&WorkspaceOp::Remove("mor-1".to_owned()));
    assert_eq!(removed.message, "Removed mor-1");
    assert!(!root.exists());

    // The branch is still in the clone, with its work.
    fixture.owner(&new_workspace());
    assert!(tree.join("new.txt").exists());
}

#[test]
fn a_bare_clone_works_too_and_files_of_ones_own_stay() {
    let mut fixture = Fixture::new(&ProjectSetup::default());
    fixture.keep_bare();
    fixture.owner(&new_workspace());
    let root = fixture.dir.path().join("work/web/mor-1");
    fs::write(root.join("mine.txt"), "keep").unwrap();
    let removed = fixture.owner(&WorkspaceOp::Remove("mor-1".to_owned()));
    assert!(
        removed.message.contains("other files stay"),
        "{}",
        removed.message
    );
    assert!(root.join("mine.txt").exists() && !root.join("app").exists());
}

#[test]
fn a_failed_setup_keeps_the_folder_and_a_failed_clone_leaves_nothing() {
    let fixture = Fixture::new(&ProjectSetup {
        setup: "exit 3".to_owned(),
        ..ProjectSetup::default()
    });
    let refusal = fixture.refused(&new_workspace());
    assert!(refusal.contains("the workspace is there"), "{refusal}");
    fixture.owner(&WorkspaceOp::Show("mor-1".to_owned()));

    fixture.add_repo("/nowhere/at/all");
    let second = WorkspaceOp::Create {
        project: None,
        issue: Some(morgan_issues_model::IssueKey(1)),
        name: Some("second".to_owned()),
    };
    let refusal = fixture.refused(&second);
    assert!(refusal.contains("git clone failed"), "{refusal}");
    assert!(!fixture.dir.path().join("work/web/second").exists());
    // Nor is it left on record.
    fixture.refused(&WorkspaceOp::Show("second".to_owned()));
}

#[test]
fn an_agent_needs_a_token_for_the_issue_and_no_one_else_may_hold_it() {
    let fixture = Fixture::new(&ProjectSetup::default());
    let reply = fixture.run(&Auth::Nothing, &new_workspace());
    let Reply::Failed(failure) = reply else {
        panic!("{reply:?}")
    };
    assert!(failure.message.contains("needs a token"));
    let holder = fixture.token("first", "MOR-1");
    let other = fixture.token("second", "tasks");
    let reply = fixture.run(&Auth::Token(other), &new_workspace());
    assert!(matches!(reply, Reply::Failed(_)), "{reply:?}");
    let reply = fixture.run(&Auth::Token(holder), &new_workspace());
    assert!(matches!(reply, Reply::Workspace(_)), "{reply:?}");
    assert!(fixture.history().contains("workspace mor-1 created"));
}

#[test]
fn each_repository_of_a_workspace_is_removed_from_its_own_clone() {
    let fixture = Fixture::new(&ProjectSetup::default());
    let second = fixture.dir.path().join("lib");
    fs::create_dir(&second).unwrap();
    git(&second, &["init", "-b", "main"]);
    git(&second, &["commit", "--allow-empty", "-m", "start"]);
    fixture.add_repo(&second.to_string_lossy());
    fixture.owner(&new_workspace());

    let removed = fixture.owner(&WorkspaceOp::Remove("mor-1".to_owned()));
    assert_eq!(removed.message, "Removed mor-1");
    assert!(!fixture.dir.path().join("work/web/mor-1").exists());
}

#[test]
fn a_projects_files_are_copied_with_their_folders_and_without_git() {
    let fixture = Fixture::new(&ProjectSetup::default());
    let files = fixture.dir.path().join("files");
    for folder in ["docs", ".git"] {
        fs::create_dir(files.join(folder)).unwrap();
        fs::write(files.join(folder).join("note"), "x").unwrap();
    }
    fixture.owner(&new_workspace());
    let root = fixture.dir.path().join("work/web/mor-1");
    assert!(root.join("docs/note").exists());
    assert!(!root.join(".git").exists());
}

#[test]
fn the_folder_to_work_in_is_made_once_and_waited_for() {
    let fixture = Fixture::new(&ProjectSetup {
        setup: "sleep 1; touch ready".to_owned(),
        ..ProjectSetup::default()
    });
    let ready = fixture.dir.path().join("work/web/mor-1/ready");
    thread::scope(|scope| {
        let first = scope.spawn(|| fixture.for_issue(&|| false));
        while !fixture.dir.path().join("work/web/mor-1").exists() {
            thread::sleep(Duration::from_millis(10));
        }
        // Whoever no longer wants it does not wait for the one making it.
        let gave_up = fixture.for_issue(&|| true).unwrap_err();
        assert!(gave_up.contains("stopped"), "{gave_up}");
        let second = fixture.for_issue(&|| false).unwrap();
        assert!(ready.exists(), "handed over before its setup ended");
        assert_eq!(first.join().unwrap().unwrap(), second);
    });
}

#[test]
fn a_setup_that_did_not_finish_is_not_handed_over() {
    let fixture = Fixture::new(&ProjectSetup {
        setup: "exit 3".to_owned(),
        ..ProjectSetup::default()
    });
    let failed = fixture.for_issue(&|| false).unwrap_err();
    assert!(failed.contains("failed"), "{failed}");
    let again = fixture.for_issue(&|| false).unwrap_err();
    assert!(again.contains("did not finish"), "{again}");
}
