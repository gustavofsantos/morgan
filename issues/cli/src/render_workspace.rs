//! Workspaces and settings as text.

use morgan_issues_model::{Settings, Workspace, WorkspaceReport};

pub(crate) fn workspace(one: &Workspace) -> Vec<String> {
    let running = if one.running { " (running)" } else { "" };
    let mut lines = vec![
        format!("{}{running}", one.name),
        format!("  path: {}", one.path),
        format!("  project: {}", one.project),
    ];
    if let Some(issue) = one.issue {
        lines.push(format!("  issue: {issue}"));
    }
    lines.push(format!("  ports: from {}", one.port_base));
    lines.extend(
        one.worktrees
            .iter()
            .map(|tree| format!("  - {}: {} at {}", tree.repo, tree.branch, tree.path)),
    );
    lines
}

pub(crate) fn report(report: &WorkspaceReport) -> Vec<String> {
    let mut lines = vec![format!("✓ {}", report.message)];
    lines.extend(workspace(&report.workspace));
    lines.extend(
        report
            .changes
            .iter()
            .map(|change| format!("  only here: {change}")),
    );
    lines
}

pub(crate) fn settings(settings: &Settings) -> Vec<String> {
    vec![
        format!("clone_dir: {}", settings.clone_dir),
        format!("workspace_dir: {}", settings.workspace_dir),
        format!("branch: {}", settings.branch),
    ]
}
