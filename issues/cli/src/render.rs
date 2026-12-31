//! Replies as text: short, in reading order, `key: value` where an agent may need to copy a value.

use crate::render_automation::{listed, run, shown};
use crate::render_whiteboard::{summary, surface};
use crate::render_workspace::{report, settings, workspace};
use morgan_issues_model::{
    BoardSummary, BoardView, Card, ColumnView, Grant, HistoryEntry, IssueView, Priority,
    RelationType, Reply, Scope,
};

pub(crate) fn render(reply: &Reply) -> String {
    let lines = match reply {
        Reply::Boards(boards) => boards.iter().flat_map(board_summary).collect(),
        Reply::Board(board) => board_view(board),
        Reply::Issues(cards) if cards.is_empty() => vec!["no matches".to_owned()],
        Reply::Issues(cards) => cards
            .iter()
            .map(|card| format!("{} ({}/{})", card_line(card), card.board, card.column))
            .collect(),
        Reply::Issue(issue) => issue_view(issue),
        Reply::Token(grant) => token(grant),
        Reply::RelationTypes(kinds) => kinds.iter().map(relation_type).collect(),
        Reply::Projects(projects) if projects.is_empty() => vec!["no projects".to_owned()],
        Reply::Projects(projects) => projects
            .iter()
            .map(|project| {
                let repos: Vec<&str> = project.setup.repos.iter().map(|r| r.url.as_str()).collect();
                let repos = if repos.is_empty() {
                    String::new()
                } else {
                    format!(" repos: {}", repos.join(", "))
                };
                format!("{} ({}){repos}", project.id, project.name)
            })
            .collect(),
        Reply::Workspaces(all) if all.is_empty() => vec!["no workspaces".to_owned()],
        Reply::Workspaces(all) => all.iter().flat_map(workspace).collect(),
        Reply::Workspace(done) => report(done),
        Reply::Settings(kept) => settings(kept),
        Reply::Whiteboards(all) if all.is_empty() => vec!["no whiteboards".to_owned()],
        Reply::Whiteboards(all) => all.iter().map(summary).collect(),
        Reply::Whiteboard(found) => surface(found),
        Reply::Automations(all) if all.is_empty() => vec!["no automations".to_owned()],
        Reply::Automations(all) => all.iter().map(listed).collect(),
        Reply::Automation(report) => shown(report),
        Reply::Run(one) => run(one),
        Reply::Runs(all) if all.is_empty() => vec!["no runs".to_owned()],
        Reply::Runs(all) => all.iter().flat_map(run).collect(),
        Reply::Plan(lines) => lines.clone(),
        Reply::Done(message) => vec![format!("✓ {message}")],
        Reply::Failed(failure) => vec![format!("✗ {}", failure.message)],
    };
    lines.join("\n")
}

/// Leaves out what was never written.
fn field(name: &str, value: &str) -> Option<String> {
    (!value.is_empty()).then(|| format!("  {name}: {value}"))
}

fn relation_type(kind: &RelationType) -> String {
    if kind.id == kind.inverse_id {
        format!("{} ({})", kind.id, kind.name)
    } else {
        format!(
            "{} ({}) / {} ({})",
            kind.id, kind.name, kind.inverse_id, kind.inverse
        )
    }
}

fn board_summary(board: &BoardSummary) -> Vec<String> {
    let mut lines = vec![format!("{} ({})", board.id, board.name)];
    lines.extend(field("purpose", &board.purpose));
    lines.extend(field("create_when", &board.create_when));
    lines.extend(field("new_issues_start_in", &board.new_issues_start_in));
    lines.extend(field("done_column", &board.done_column));
    lines
}

fn board_view(board: &BoardView) -> Vec<String> {
    let mut lines = vec![format!("{} ({})", board.id, board.name)];
    lines.extend(field("purpose", &board.purpose));
    lines.extend(field("create_when", &board.create_when));
    lines.extend(field("new_issues_start_in", &board.new_issues_start_in));
    lines.extend(field("done_column", &board.done_column));
    for column in &board.columns {
        lines.push(String::new());
        lines.extend(column_view(column));
    }
    lines
}

fn column_view(column: &ColumnView) -> Vec<String> {
    let mut lines = vec![format!("{} ({})", column.id, column.name)];
    lines.extend(field("purpose", &column.purpose));
    lines.extend(field("enter_when", &column.enter_when));
    lines.extend(field("leave_when", &column.leave_when));
    if column.requires_comment {
        lines.push("  requires_comment: true".to_owned());
    }
    if !column.agents_can_move_here {
        lines.push("  agents_can_move_here: false".to_owned());
    }
    lines.extend(
        column
            .cards
            .iter()
            .map(|card| format!("  - {}", card_line(card))),
    );
    lines
}

fn card_line(card: &Card) -> String {
    let priority = if card.priority == Priority::None {
        String::new()
    } else {
        format!(" [{}]", card.priority.word())
    };
    let held = card
        .held_by
        .as_ref()
        .map_or_else(String::new, |name| format!(" held_by: {name}"));
    format!("{} {}{priority}{held}", card.key, card.title)
}

fn issue_view(issue: &IssueView) -> Vec<String> {
    let mut lines = vec![
        format!("{} {}", issue.key, issue.title),
        format!("board: {}", issue.board),
        format!("column: {}", issue.column),
        format!("priority: {}", issue.priority.word()),
    ];
    if let Some(project) = &issue.project {
        lines.push(format!("project: {project}"));
    }
    if issue.archived {
        lines.push("archived: yes".to_owned());
    }
    if let Some(name) = &issue.held_by {
        lines.push(format!("held_by: {name}"));
    }
    if !issue.description.is_empty() {
        lines.extend([String::new(), issue.description.clone()]);
    }
    if !issue.relations.is_empty() {
        lines.extend([String::new(), "relations:".to_owned()]);
        lines.extend(
            issue
                .relations
                .iter()
                .map(|tie| format!("- {} {} ({}): {}", tie.id, tie.other, tie.column, tie.title)),
        );
    }
    lines.extend(entries("comments", &issue.comments));
    lines.extend(entries("history", &issue.history));
    lines
}

fn entries(title: &str, entries: &[HistoryEntry]) -> Vec<String> {
    if entries.is_empty() {
        return Vec::new();
    }
    let mut lines = vec![String::new(), format!("{title}:")];
    for entry in entries {
        let id = entry
            .comment
            .map_or_else(String::new, |id| format!("{id} "));
        lines.push(format!("- {id}{}: {}", entry.author.name(), entry.text));
        if !entry.answers.is_empty() {
            lines.push(format!("  answers offered: {}", entry.answers.join(" | ")));
        }
    }
    lines
}

fn token(grant: &Grant) -> Vec<String> {
    let holds: Vec<String> = grant
        .holds
        .iter()
        .map(|key| format!("mi://issue/{key}"))
        .collect();
    vec![
        format!("token: {}", grant.token),
        format!("name: {}", grant.name),
        match &grant.scope {
            Scope::Board(_) => format!("board: {}", grant.scope),
            Scope::Whiteboard(_) => format!("whiteboard: {}", grant.scope),
        },
        format!("holds: [{}]", holds.join(", ")),
        format!(
            "expires: after {} minutes without a write",
            grant.expires_in_minutes
        ),
    ]
}
