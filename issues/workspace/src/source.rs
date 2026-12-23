//! The one clone of each repository, which the worktrees of every workspace share.

use std::fs;
use std::path::{Path, PathBuf};

use morgan_issues_model::{Repo, Settings};

use crate::git::git;
use crate::paths::expand;

/// What `git clone` is given: `owner/name` is a repository on GitHub.
fn address(url: &str) -> String {
    let path = expand(url);
    let short = url.split('/').count() == 2 && !url.contains(':') && !url.starts_with(['.', '~']);
    if path.exists() {
        path.to_string_lossy().into_owned()
    } else if short && !url.starts_with('/') {
        format!("https://github.com/{url}.git")
    } else {
        url.to_owned()
    }
}

/// Its folder: the last two parts of the address, so two of the same name stay apart.
fn folder(url: &str) -> String {
    let trimmed = url.trim_end_matches('/').trim_end_matches(".git");
    let mut parts: Vec<&str> = trimmed
        .rsplit(['/', ':'])
        .filter(|part| !part.is_empty() && *part != "." && *part != "..")
        .take(2)
        .collect();
    parts.reverse();
    parts.join("-")
}

/// The clone of `repo`, made on first use and fetched when the settings ask for it.
pub(crate) fn clone_of(repo: &Repo, settings: &Settings) -> Result<PathBuf, String> {
    let root = expand(&settings.clone_dir);
    fs::create_dir_all(&root).map_err(|error| format!("{}: {error}", root.display()))?;
    let dir = root.join(folder(&repo.url));
    if !dir.exists() {
        clone(&root, &dir, &address(&repo.url), settings.bare)?;
    } else if settings.fetch_first {
        git(&dir, &["fetch", "--prune", "origin"])?;
    }
    Ok(dir)
}

fn clone(root: &Path, dir: &Path, address: &str, bare: bool) -> Result<(), String> {
    let target = dir.to_string_lossy();
    if !bare {
        return git(root, &["clone", "--", address, &target]).map(drop);
    }
    git(root, &["clone", "--bare", "--", address, &target])?;
    // A bare clone tracks no remote branches until told to.
    let refspec = "+refs/heads/*:refs/remotes/origin/*";
    git(dir, &["config", "remote.origin.fetch", refspec])?;
    git(dir, &["fetch", "origin"])?;
    git(dir, &["remote", "set-head", "origin", "--auto"]).map(drop)
}
