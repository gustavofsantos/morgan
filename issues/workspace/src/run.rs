//! One workspace operation from start to end.

use std::sync::{Mutex, MutexGuard, PoisonError, TryLockError};
use std::thread;
use std::time::Duration;

use morgan_issues_core::{Core, Job};
use morgan_issues_model::{
    Auth, Command, ErrorCode, Failure, IssueKey, Read, Reply, WorkspaceOp, WorkspaceReport,
};

use crate::create::{UNFINISHED, create, unfinished};
use crate::remove::remove;
use crate::scripts;
use crate::state::changes;

/// Runs operations one at a time, so two never fight over a clone or a name.
#[derive(Default)]
pub struct Workspaces(Mutex<()>);

impl Workspaces {
    /// Carries out `op`. A refusal is a reply too.
    pub fn run(&self, core: &Mutex<Core>, auth: &Auth, op: &WorkspaceOp) -> Reply {
        self.run_until(core, auth, op, &|| false)
    }

    /// [`Workspaces::run`], ending the project's command when `cancelled` says so.
    pub fn run_until(
        &self,
        core: &Mutex<Core>,
        auth: &Auth,
        op: &WorkspaceOp,
        cancelled: &dyn Fn() -> bool,
    ) -> Reply {
        // Looking waits for nobody.
        let _one_at_a_time = (!matches!(op, WorkspaceOp::Show(_)))
            .then(|| self.0.lock().unwrap_or_else(PoisonError::into_inner));
        match perform(core, auth, op, cancelled) {
            Ok(report) => Reply::Workspace(Box::new(report)),
            Err(failure) => Reply::Failed(failure),
        }
    }
}

impl Workspaces {
    /// The folder of the issue's workspace for one who is about to work in it: made if it has
    /// none, and only once whoever is making one is done.
    ///
    /// # Errors
    /// When it cannot be made, its setup never finished, or `cancelled` says to give up.
    pub fn for_issue(
        &self,
        core: &Mutex<Core>,
        auth: &Auth,
        issue: IssueKey,
        cancelled: &dyn Fn() -> bool,
    ) -> Result<String, String> {
        let _one_at_a_time = self.wait(cancelled)?;
        let listed = core
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .run(Command::Read(Read::Workspaces));
        let Reply::Workspaces(all) = listed else {
            return Err("the workspaces cannot be read".to_owned());
        };
        if let Some(found) = all.into_iter().find(|one| one.issue == Some(issue)) {
            if unfinished(&found.path) {
                let name = found.name;
                return Err(format!(
                    "the setup of workspace {name} did not finish: remove it, or fix it and delete its .mi/{UNFINISHED}"
                ));
            }
            return Ok(found.path);
        }
        let create = WorkspaceOp::Create {
            project: None,
            issue: Some(issue),
            name: None,
        };
        perform(core, auth, &create, cancelled)
            .map(|report| report.workspace.path)
            .map_err(|failure| failure.message)
    }

    /// The turn to work on workspaces, waited for only while it is wanted.
    fn wait(&self, cancelled: &dyn Fn() -> bool) -> Result<MutexGuard<'_, ()>, String> {
        loop {
            match self.0.try_lock() {
                Ok(guard) => return Ok(guard),
                Err(TryLockError::Poisoned(poisoned)) => return Ok(poisoned.into_inner()),
                Err(TryLockError::WouldBlock) => {}
            }
            if cancelled() {
                return Err("stopped while another workspace was being made".to_owned());
            }
            thread::sleep(Duration::from_millis(20));
        }
    }
}

fn perform(
    core: &Mutex<Core>,
    auth: &Auth,
    op: &WorkspaceOp,
    cancelled: &dyn Fn() -> bool,
) -> Result<WorkspaceReport, Failure> {
    let locked = || core.lock().unwrap_or_else(PoisonError::into_inner);
    let mut job = locked().workspace_job(auth, op)?;
    let name = job.workspace.name.clone();
    let message = match op {
        WorkspaceOp::Create { .. } => {
            // A failed setup command leaves the folder, which then has to be on record.
            let made = create(&job, cancelled);
            if made.is_ok() || crate::paths::expand(&job.workspace.path).exists() {
                locked().save_workspace(&job, "created")?;
            } else {
                locked().release_workspace(&job)?;
            }
            made.map_err(refused)?;
            format!("Created {name} at {}", job.workspace.path)
        }
        WorkspaceOp::Start(_) => {
            step(core, &mut job, true)?;
            format!("Started {name}")
        }
        WorkspaceOp::Stop(_) => {
            step(core, &mut job, false)?;
            format!("Stopped {name}")
        }
        WorkspaceOp::Remove(_) => {
            let left = remove(&job).map_err(refused)?;
            locked().forget_workspace(&job)?;
            left.map_or_else(
                || format!("Removed {name}"),
                |left| format!("Removed {name}; {left}"),
            )
        }
        WorkspaceOp::Show(_) => name,
    };
    let changes = if matches!(op, WorkspaceOp::Show(_)) {
        changes(&job.workspace)
    } else {
        Vec::new()
    };
    Ok(WorkspaceReport {
        message,
        workspace: job.workspace,
        changes,
    })
}

/// Starts or stops the environment and records which it is now.
fn step(core: &Mutex<Core>, job: &mut Job, start: bool) -> Result<(), Failure> {
    let (step, command, done) = if start {
        ("up", &job.setup.up, "started")
    } else {
        ("down", &job.setup.down, "stopped")
    };
    scripts::run(&job.workspace, step, command).map_err(refused)?;
    job.workspace.running = start;
    core.lock()
        .unwrap_or_else(PoisonError::into_inner)
        .save_workspace(job, done)
}

fn refused(message: String) -> Failure {
    Failure {
        code: ErrorCode::Invalid,
        message,
    }
}
