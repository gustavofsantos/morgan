//! What may be set up for code, and by whom.

use morgan_issues_model::{
    Auth, ErrorCode, ProjectColor, ProjectSetup, Read, Reply, Repo, Settings, WorkspaceOp, Write,
};

use crate::support::Tracker;

fn setup(urls: &[&str]) -> Write {
    let repos = urls.iter().map(|url| Repo {
        name: String::new(),
        url: (*url).to_owned(),
    });
    Write::ConfigureProject {
        project: "web".to_owned(),
        setup: ProjectSetup {
            repos: repos.collect(),
            ..ProjectSetup::default()
        },
    }
}

fn refusal(tracker: &mut Tracker, auth: Auth, write: Write) -> ErrorCode {
    let reply = tracker.write(auth, write);
    let Reply::Failed(failure) = reply else {
        panic!("done: {reply:?}")
    };
    failure.code
}

fn web() -> Tracker {
    let mut tracker = Tracker::new();
    let create = Write::CreateProject {
        name: "Web".to_owned(),
        color: ProjectColor::default(),
    };
    tracker.done(Auth::Owner, create);
    tracker
}

#[test]
fn repositories_are_named_after_their_address_and_apart() {
    let mut tracker = web();
    tracker.done(
        Auth::Owner,
        setup(&["acme/site", "git@example.com:other/site.git"]),
    );
    let reply = tracker
        .0
        .run(morgan_issues_model::Command::Read(Read::Projects));
    let Reply::Projects(projects) = reply else {
        panic!("{reply:?}")
    };
    let names: Vec<_> = projects[0].setup.repos.iter().map(|r| &r.name).collect();
    assert_eq!(names, ["site", "site-2"]);
}

#[test]
fn only_the_owner_sets_up_and_nothing_passes_for_an_option() {
    let mut tracker = web();
    let agent = tracker.token("agent", "tasks");
    assert_eq!(
        refusal(&mut tracker, agent.clone(), setup(&["acme/site"])),
        ErrorCode::Denied
    );
    let save = Write::SaveSettings(Settings::default());
    assert_eq!(refusal(&mut tracker, agent, save), ErrorCode::Denied);
    let option = setup(&["--upload-pack=evil"]);
    assert_eq!(
        refusal(&mut tracker, Auth::Owner, option),
        ErrorCode::Invalid
    );
    for branch in ["mi/fixed", "-x{workspace}", "a {workspace}"] {
        let settings = Settings {
            branch: branch.to_owned(),
            ..Settings::default()
        };
        let save = Write::SaveSettings(settings);
        assert_eq!(refusal(&mut tracker, Auth::Owner, save), ErrorCode::Invalid);
    }
}

#[test]
fn a_workspace_being_made_keeps_its_project_and_issue() {
    let mut tracker = web();
    tracker.done(Auth::Owner, setup(&["acme/site"]));
    let issue = tracker.file(Auth::Owner, "Work");
    let create = WorkspaceOp::Create {
        project: Some("web".to_owned()),
        issue: Some(issue),
        name: None,
    };
    // The job is taken and git has not run yet.
    let job = tracker.0.workspace_job(&Auth::Owner, &create).unwrap();
    for write in [
        Write::RemoveProject("web".to_owned()),
        Write::DeleteIssue(issue),
    ] {
        assert_eq!(
            refusal(&mut tracker, Auth::Owner, write),
            ErrorCode::Invalid
        );
    }
    tracker.0.release_workspace(&job).unwrap();
    tracker.done(Auth::Owner, Write::DeleteIssue(issue));
}
