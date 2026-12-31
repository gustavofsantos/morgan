//! Making a workspace's folder: its worktrees, the project's files and its setup command.

use std::fs;
use std::path::{Path, PathBuf};

use morgan_issues_core::Job;
use morgan_issues_model::Worktree;

use crate::files::copy_into;
use crate::git::git;
use crate::paths::expand;
use crate::scripts;
use crate::source::clone_of;

/// Makes the folder. A failed setup command keeps it, to be looked at; anything failing before
/// that is undone.
pub(crate) fn create(job: &Job, cancelled: &dyn Fn() -> bool) -> Result<(), String> {
    let root = expand(&job.workspace.path);
    if root.exists() {
        return Err(format!("{} already exists", root.display()));
    }
    let mut made = Vec::new();
    if let Err(error) = fill(job, &mut made) {
        for (clone, worktree) in made {
            // Just made, so it holds nothing of anyone's.
            drop(git(&clone, &["worktree", "remove", "--force", &worktree]));
        }
        drop(fs::remove_dir_all(&root));
        return Err(error);
    }
    // On disk until the setup succeeds, so that one cut short is not taken for a workspace.
    let mark = root.join(".mi").join(UNFINISHED);
    let marked = fs::create_dir_all(root.join(".mi")).and_then(|()| fs::write(&mark, ""));
    marked.map_err(|error| format!("{}: {error}", mark.display()))?;
    scripts::run_until(&job.workspace, "setup", &job.setup.setup, cancelled)
        .map_err(|error| format!("the workspace is there, but {error}"))?;
    drop(fs::remove_file(&mark));
    Ok(())
}

pub(crate) const UNFINISHED: &str = "setup-unfinished";

/// Whether the setup of the workspace at `path` never finished.
pub(crate) fn unfinished(path: &str) -> bool {
    expand(path).join(".mi").join(UNFINISHED).exists()
}

/// Adds each worktree, noting it in `made`, then the files.
fn fill(job: &Job, made: &mut Vec<(PathBuf, String)>) -> Result<(), String> {
    let root = expand(&job.workspace.path);
    fs::create_dir_all(&root).map_err(|error| format!("{}: {error}", root.display()))?;
    for (repo, worktree) in job.setup.repos.iter().zip(&job.workspace.worktrees) {
        let clone = clone_of(repo, &job.settings)?;
        let path = expand(&worktree.path).to_string_lossy().into_owned();
        add(&clone, worktree, &path)?;
        made.push((clone, path));
    }
    if !job.setup.files.is_empty() {
        let from = expand(&job.setup.files);
        copy_into(&from, &root).map_err(|error| format!("{}: {error}", from.display()))?;
    }
    Ok(())
}

/// On the branch when the clone has it already, else on a new one from the remote's main branch.
fn add(clone: &Path, worktree: &Worktree, path: &str) -> Result<(), String> {
    git(clone, &["worktree", "prune"])?;
    let branch = worktree.branch.as_str();
    let local = format!("refs/heads/{branch}");
    if git(clone, &["rev-parse", "--verify", "--quiet", &local]).is_ok() {
        git(clone, &["worktree", "add", path, branch]).map(drop)
    } else {
        let start = "origin/HEAD";
        git(
            clone,
            &["worktree", "add", "--no-track", "-b", branch, path, start],
        )
        .map(drop)
    }
}
