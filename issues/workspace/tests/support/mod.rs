use std::path::Path;
use std::process::Command as Process;
use std::sync::Mutex;

use morgan_issues_core::Core;
use morgan_issues_model::{
    Auth, BoardPatch, Command, IssueDraft, IssueKey, ProjectColor, ProjectSetup, Read, Reply, Repo,
    Settings, Target, WorkspaceOp, WorkspaceReport, Write,
};
use morgan_issues_store::SqliteStore;
use morgan_issues_workspace::Workspaces;
use tempfile::TempDir;

/// A tracker with a project `web` whose repository is `app`, and one issue of it.
pub(crate) struct Fixture {
    pub dir: TempDir,
    core: Mutex<Core>,
    workspaces: Workspaces,
}

pub(crate) fn git(dir: &Path, args: &[&str]) -> String {
    let output = Process::new("git")
        .args(["-c", "user.name=test", "-c", "user.email=test@example.com"])
        .args(args)
        .current_dir(dir)
        .output()
        .unwrap();
    assert!(output.status.success(), "{args:?}: {output:?}");
    String::from_utf8(output.stdout).unwrap().trim().to_owned()
}

/// Of MOR-1, named after it.
pub(crate) fn new_workspace() -> WorkspaceOp {
    WorkspaceOp::Create {
        project: None,
        issue: Some(IssueKey(1)),
        name: None,
    }
}

impl Fixture {
    pub(crate) fn new(setup: &ProjectSetup) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let origin = dir.path().join("app");
        std::fs::create_dir(&origin).unwrap();
        git(&origin, &["init", "-b", "main"]);
        git(&origin, &["commit", "--allow-empty", "-m", "start"]);
        let files = dir.path().join("files");
        std::fs::create_dir(&files).unwrap();
        std::fs::write(files.join("AGENTS.md"), "notes").unwrap();
        let store = SqliteStore::in_memory().unwrap();
        let fixture = Self {
            core: Mutex::new(Core::new(Box::new(store), || 1_000)),
            workspaces: Workspaces::default(),
            dir,
        };
        fixture.write(Write::CreateBoard {
            name: "Tasks".to_owned(),
            patch: BoardPatch::default(),
        });
        fixture.write(Write::CreateProject {
            name: "Web".to_owned(),
            color: ProjectColor::default(),
        });
        fixture.configure(ProjectSetup {
            repos: vec![repo(&origin.to_string_lossy())],
            files: files.to_string_lossy().into_owned(),
            ..setup.clone()
        });
        fixture.settings(false);
        fixture.write(Write::CreateIssue(IssueDraft {
            title: "First".to_owned(),
            project: Some("web".to_owned()),
            parent: None,
            ..IssueDraft::default()
        }));
        fixture
    }

    fn settings(&self, bare: bool) {
        let at = |name: &str| self.dir.path().join(name).to_string_lossy().into_owned();
        self.write(Write::SaveSettings(Settings {
            clone_dir: at("clones"),
            workspace_dir: at("work"),
            bare,
            ..Settings::default()
        }));
    }

    pub(crate) fn keep_bare(&mut self) {
        self.settings(true);
    }

    fn configure(&self, setup: ProjectSetup) {
        self.write(Write::ConfigureProject {
            project: "web".to_owned(),
            setup,
        });
    }

    pub(crate) fn add_repo(&self, url: &str) {
        let Reply::Projects(projects) = self.send(Command::Read(Read::Projects)) else {
            panic!("no projects")
        };
        let mut setup = projects.into_iter().next().unwrap().setup;
        setup.repos.push(repo(url));
        self.configure(setup);
    }

    fn send(&self, command: Command) -> Reply {
        self.core.lock().unwrap().run(command)
    }

    fn write(&self, write: Write) {
        let reply = self.send(Command::Write(Auth::Owner, write));
        assert!(matches!(reply, Reply::Done(_)), "{reply:?}");
    }

    pub(crate) fn token(&self, name: &str, target: &str) -> String {
        let reply = self.send(Command::RequestToken {
            name: name.to_owned(),
            target: target.parse::<Target>().unwrap(),
        });
        let Reply::Token(grant) = reply else {
            panic!("{reply:?}")
        };
        grant.token
    }

    pub(crate) fn history(&self) -> String {
        format!("{:?}", self.send(Command::Read(Read::Issue(IssueKey(1)))))
    }

    pub(crate) fn run(&self, auth: &Auth, op: &WorkspaceOp) -> Reply {
        self.workspaces.run(&self.core, auth, op)
    }

    /// The folder an automation on MOR-1 would work in.
    pub(crate) fn for_issue(&self, cancelled: &dyn Fn() -> bool) -> Result<String, String> {
        self.workspaces
            .for_issue(&self.core, &Auth::Owner, IssueKey(1), cancelled)
    }

    pub(crate) fn owner(&self, op: &WorkspaceOp) -> WorkspaceReport {
        let reply = self.run(&Auth::Owner, op);
        let Reply::Workspace(report) = reply else {
            panic!("{reply:?}")
        };
        *report
    }

    pub(crate) fn refused(&self, op: &WorkspaceOp) -> String {
        let reply = self.run(&Auth::Owner, op);
        let Reply::Failed(failure) = reply else {
            panic!("{reply:?}")
        };
        failure.message
    }
}

fn repo(url: &str) -> Repo {
    Repo {
        name: String::new(),
        url: url.to_owned(),
    }
}
