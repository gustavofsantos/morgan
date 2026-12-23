//! What a workspace holds that is nowhere else.

use morgan_issues_model::Workspace;

use crate::git::git;
use crate::paths::expand;

/// A line per thing that would be lost with the workspace; none when all is pushed. When git cannot
/// tell, that is a line too: nothing is taken for safe.
pub(crate) fn changes(workspace: &Workspace) -> Vec<String> {
    let mut found = Vec::new();
    for worktree in &workspace.worktrees {
        let dir = expand(&worktree.path);
        if !dir.exists() {
            continue;
        }
        let repo = &worktree.repo;
        match git(&dir, &["status", "--porcelain"]) {
            Ok(status) if status.is_empty() => {}
            Ok(_) => found.push(format!("{repo}: changes not committed")),
            Err(error) => found.push(format!("{repo}: {error}")),
        }
        match git(&dir, &["rev-list", "--count", "HEAD", "--not", "--remotes"]) {
            Ok(count) if count == "0" => {}
            Ok(count) => found.push(format!("{repo}: {count} commits not pushed")),
            Err(error) => found.push(format!("{repo}: {error}")),
        }
    }
    found
}
