//! The rules of workspaces: who may do what, and the record of each. Running git and the scripts
//! is done outside, from the [`Job`] given here, and recorded here when it worked.

use morgan_issues_model::{
    Actor, Auth, Failure, IssueKey, ProjectSetup, Settings, Workspace, WorkspaceOp, Worktree,
};

use crate::projects::existing;
use crate::rights::Writer;
use crate::slug::slug;
use crate::text::{NAME_MAX, required};
use crate::writes::Writing;
use crate::{Core, CoreError, Tx};

/// What to carry out, with all it takes.
pub struct Job {
    /// The record as it is.
    pub workspace: Workspace,
    pub setup: ProjectSetup,
    pub settings: Settings,
    pub actor: Actor,
}

impl Core {
    /// Checks the right to do `op` and says what it takes. A workspace to create is on record from
    /// here on: whoever fails to make its folder releases it.
    ///
    /// # Errors
    /// The refusal to reply with.
    pub fn workspace_job(&mut self, auth: &Auth, op: &WorkspaceOp) -> Result<Job, Failure> {
        self.job(auth, op).map_err(|error| error.failure())
    }

    fn job(&mut self, auth: &Auth, op: &WorkspaceOp) -> Result<Job, CoreError> {
        let now = (self.clock)();
        self.leases.expire(now);
        let mut reserving = self.store.begin()?;
        let tx = reserving.as_ref();
        let settings = tx.settings()?.unwrap_or_default();
        let workspace = match op {
            WorkspaceOp::Create {
                project,
                issue,
                name,
            } => new_workspace(tx, &settings, project.as_deref(), *issue, name.as_deref())?,
            WorkspaceOp::Start(name)
            | WorkspaceOp::Stop(name)
            | WorkspaceOp::Remove(name)
            | WorkspaceOp::Show(name) => find(tx, name)?,
        };
        let setup = existing(tx, &workspace.project)?.setup;
        // Looking is free, as all reading is.
        let actor = if matches!(op, WorkspaceOp::Show(_)) {
            Actor::Owner
        } else {
            let writer = Writer::new(auth, &self.leases)?;
            if let Writer::Agent(_) = &writer {
                let key = workspace.issue.ok_or_else(|| {
                    CoreError::Denied("agents only write an issue's workspace".to_owned())
                })?;
                let board = tx.issue(key)?.ok_or(CoreError::NoIssue(key))?.board;
                writer.on_issue(&board, key, &self.leases)?;
            }
            writer.actor()
        };
        // On record before git runs, so what it is made from cannot be removed meanwhile.
        if matches!(op, WorkspaceOp::Create { .. }) {
            reserving.put_workspace(&workspace)?;
            reserving.commit()?;
        }
        Ok(Job {
            workspace,
            setup,
            settings,
            actor,
        })
    }

    /// Drops the record of a workspace whose folder was never made.
    ///
    /// # Errors
    /// When it cannot be stored.
    pub fn release_workspace(&mut self, job: &Job) -> Result<(), Failure> {
        let released = (|| {
            let mut tx = self.store.begin()?;
            tx.remove_workspace(&job.workspace.name)?;
            tx.commit().map_err(CoreError::from)
        })();
        released.map_err(|error: CoreError| error.failure())
    }

    /// Keeps the record, and says on its issue what happened.
    ///
    /// # Errors
    /// When it cannot be stored.
    pub fn save_workspace(&mut self, job: &Job, done: &str) -> Result<(), Failure> {
        self.note(job, done, |writing| {
            writing.tx.put_workspace(&job.workspace)
        })
    }

    /// Drops the record of a removed workspace.
    ///
    /// # Errors
    /// When it cannot be stored.
    pub fn forget_workspace(&mut self, job: &Job) -> Result<(), Failure> {
        self.note(job, "removed", |writing| {
            writing.tx.remove_workspace(&job.workspace.name)
        })
    }

    fn note(
        &mut self,
        job: &Job,
        done: &str,
        change: impl FnOnce(&mut Writing<'_>) -> Result<(), crate::StoreError>,
    ) -> Result<(), Failure> {
        let now = (self.clock)();
        let writer = match &job.actor {
            Actor::Owner => Writer::Owner,
            Actor::Agent(name) => Writer::named(name),
        };
        let written = (|| {
            let mut writing = Writing {
                tx: self.store.begin()?,
                writer,
                now,
                touched: None,
            };
            change(&mut writing)?;
            if let Some(key) = job.workspace.issue {
                writing.record(key, format!("workspace {} {done}", job.workspace.name))?;
            }
            writing.tx.commit().map_err(CoreError::from)
        })();
        written.map_err(|error: CoreError| error.failure())
    }
}

fn find(tx: &dyn Tx, name: &str) -> Result<Workspace, CoreError> {
    tx.workspaces()?
        .into_iter()
        .find(|workspace| workspace.name == name)
        .ok_or_else(|| {
            CoreError::Invalid(format!(
                "there is no workspace `{name}`; see them with: mi workspace list"
            ))
        })
}

fn new_workspace(
    tx: &dyn Tx,
    settings: &Settings,
    project: Option<&str>,
    issue: Option<IssueKey>,
    name: Option<&str>,
) -> Result<Workspace, CoreError> {
    let of_issue = match issue {
        Some(key) => tx.issue(key)?.ok_or(CoreError::NoIssue(key))?.project,
        None => None,
    };
    let project = project.map(str::to_owned).or(of_issue).ok_or_else(|| {
        CoreError::Invalid("the issue has no project: give it one first".to_owned())
    })?;
    let setup = existing(tx, &project)?.setup;
    if setup.repos.is_empty() {
        return Err(CoreError::Invalid(format!(
            "project `{project}` has no repositories: the owner adds them on its page"
        )));
    }
    let all = tx.workspaces()?;
    let taken = all.iter().map(|one| one.name.as_str());
    let wanted = match (name, issue) {
        (Some(name), _) => required("the name", name, NAME_MAX)?,
        (None, Some(key)) => key.to_string(),
        (None, None) => {
            return Err(CoreError::Invalid("give the workspace a name".to_owned()));
        }
    };
    let name = slug(&wanted, taken);
    let path = format!(
        "{}/{project}/{name}",
        settings.workspace_dir.trim_end_matches('/')
    );
    let branch = settings.branch.replace("{workspace}", &name);
    let worktrees = setup
        .repos
        .iter()
        .map(|repo| Worktree {
            repo: repo.name.clone(),
            branch: branch.clone(),
            path: format!("{path}/{}", repo.name),
        })
        .collect();
    Ok(Workspace {
        port_base: free_ports(&all)?,
        name,
        project,
        issue,
        path,
        running: false,
        worktrees,
    })
}

/// The first block of 100 ports from 20000 that no workspace has.
fn free_ports(all: &[Workspace]) -> Result<u16, CoreError> {
    (20_000..=60_000)
        .step_by(100)
        .find(|base| all.iter().all(|one| one.port_base != *base))
        .ok_or_else(|| CoreError::Invalid("too many workspaces: remove some".to_owned()))
}
