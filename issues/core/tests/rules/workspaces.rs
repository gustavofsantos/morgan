//! The rules of workspaces, without git: who may do what with one, and what is kept of it.

use morgan_issues_model::{
    Auth, Command, ErrorCode, IssueKey, ProjectColor, ProjectSetup, Read, Reply, Repo, Workspace,
    WorkspaceOp, Write,
};

use crate::support::Tracker;

/// With the project `web`, holding one repository, and the project `empty`, holding none.
fn tracker() -> Tracker {
    let mut tracker = Tracker::new();
    for name in ["Web", "Empty"] {
        let create = Write::CreateProject {
            name: name.to_owned(),
            color: ProjectColor::default(),
        };
        tracker.done(Auth::Owner, create);
    }
    let setup = Write::ConfigureProject {
        project: "web".to_owned(),
        setup: ProjectSetup {
            repos: vec![Repo {
                name: String::new(),
                url: "acme/site".to_owned(),
            }],
            ..ProjectSetup::default()
        },
    };
    tracker.done(Auth::Owner, setup);
    tracker
}

fn create(project: Option<&str>, issue: Option<IssueKey>, name: Option<&str>) -> WorkspaceOp {
    WorkspaceOp::Create {
        project: project.map(str::to_owned),
        issue,
        name: name.map(str::to_owned),
    }
}

fn refusal(tracker: &mut Tracker, auth: &Auth, op: &WorkspaceOp) -> (ErrorCode, String) {
    let Err(failure) = tracker.0.workspace_job(auth, op) else {
        panic!("allowed: {op:?}")
    };
    (failure.code, failure.message)
}

fn listed(tracker: &mut Tracker) -> Vec<Workspace> {
    let reply = tracker.0.run(Command::Read(Read::Workspaces));
    let Reply::Workspaces(all) = reply else {
        panic!("{reply:?}")
    };
    all
}

#[test]
fn a_workspace_is_named_and_given_its_own_ports() {
    let mut tracker = tracker();
    for _ in 0..2 {
        let op = create(Some("web"), None, Some("Spike"));
        tracker.0.workspace_job(&Auth::Owner, &op).unwrap();
    }
    let all = listed(&mut tracker);
    let names: Vec<_> = all.iter().map(|one| one.name.as_str()).collect();
    assert_eq!(names, ["spike", "spike-2"]);
    assert_ne!(all[0].port_base, all[1].port_base);
    assert_eq!(all[0].worktrees[0].branch, "mi/spike");
}

#[test]
fn what_cannot_make_a_workspace_is_refused_and_leaves_no_record() {
    let mut tracker = tracker();
    let loose = tracker.file(Auth::Owner, "No project");
    for (op, said) in [
        (create(None, Some(loose), None), "no project"),
        (create(Some("empty"), None, Some("x")), "no repositories"),
        (create(Some("web"), None, None), "give the workspace a name"),
        (create(Some("web"), Some(IssueKey(9)), None), "MOR-9"),
        (WorkspaceOp::Start("gone".to_owned()), "no workspace `gone`"),
    ] {
        let (_, message) = refusal(&mut tracker, &Auth::Owner, &op);
        assert!(message.contains(said), "{message}");
    }
    assert_eq!(listed(&mut tracker), []);
}

#[test]
fn an_agent_only_writes_the_workspace_of_an_issue_it_may_write() {
    let mut tracker = tracker();
    let key = tracker.file(Auth::Owner, "Work");
    let holder = tracker.token("holder", "MOR-1");
    let other = tracker.token("other", "tasks");

    let loose = create(Some("web"), None, Some("loose"));
    let (code, _) = refusal(&mut tracker, &holder, &loose);
    assert_eq!(code, ErrorCode::Denied);
    let (code, _) = refusal(&mut tracker, &other, &create(Some("web"), Some(key), None));
    assert_eq!(code, ErrorCode::Held);
    let (code, _) = refusal(&mut tracker, &Auth::Nothing, &loose);
    assert_eq!(code, ErrorCode::Denied);
    assert_eq!(listed(&mut tracker), []);
}

#[test]
fn what_is_done_with_a_workspace_is_kept_and_told_on_its_issue() {
    let mut tracker = tracker();
    let key = tracker.file(Auth::Owner, "Work");
    let agent = tracker.token("builder", "MOR-1");
    let op = create(Some("web"), Some(key), None);
    let mut job = tracker.0.workspace_job(&agent, &op).unwrap();
    job.workspace.running = true;
    tracker.0.save_workspace(&job, "created").unwrap();
    assert!(listed(&mut tracker)[0].running);

    // Looking needs no token.
    let show = WorkspaceOp::Show("mor-1".to_owned());
    tracker.0.workspace_job(&Auth::Nothing, &show).unwrap();

    tracker.0.forget_workspace(&job).unwrap();
    assert_eq!(listed(&mut tracker), []);
    let history = tracker.show(key).history;
    let said: Vec<_> = history
        .iter()
        .map(|line| (line.author.name(), line.text.as_str()))
        .collect();
    assert!(said.contains(&("builder", "workspace mor-1 created")));
    assert!(said.contains(&("builder", "workspace mor-1 removed")));
}
