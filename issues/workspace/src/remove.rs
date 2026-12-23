//! Removing a workspace, only when nothing would be lost.

use std::fs;

use morgan_issues_core::Job;

use crate::files::remove_copies;
use crate::git::git;
use crate::paths::expand;
use crate::scripts;
use crate::source::clone_of;
use crate::state::changes;

/// Says what stayed behind, if anything did.
pub(crate) fn remove(job: &Job) -> Result<Option<String>, String> {
    let lost = changes(&job.workspace);
    if !lost.is_empty() {
        return Err(format!(
            "not removed, this would be lost:\n{}",
            lost.join("\n")
        ));
    }
    if job.workspace.running {
        scripts::run(&job.workspace, "down", &job.setup.down)?;
    }
    let mut settings = job.settings.clone();
    settings.fetch_first = false;
    for worktree in &job.workspace.worktrees {
        let path = expand(&worktree.path);
        let repo = job
            .setup
            .repos
            .iter()
            .find(|repo| repo.name == worktree.repo);
        if !path.exists() {
            continue;
        }
        let path = path.to_string_lossy().into_owned();
        // A repository taken off the project still knows its clone.
        let from = match repo {
            Some(repo) => clone_of(repo, &settings)?,
            None => expand(&worktree.path),
        };
        // Without --force, git refuses to drop what it sees as work.
        git(&from, &["worktree", "remove", &path])?;
    }
    let root = expand(&job.workspace.path);
    if !job.setup.files.is_empty() && root.exists() {
        let from = expand(&job.setup.files);
        if from.is_dir() {
            remove_copies(&from, &root).map_err(|error| error.to_string())?;
        }
    }
    drop(fs::remove_dir_all(root.join(".mi")));
    // Only an empty folder goes: what was put there by hand stays.
    if root.exists() && fs::remove_dir(&root).is_err() {
        return Ok(Some(format!("other files stay in {}", root.display())));
    }
    Ok(None)
}
