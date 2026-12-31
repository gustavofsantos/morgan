//! Whiteboards as text.

use morgan_issues_model::{Whiteboard, WhiteboardSummary};

pub(crate) fn summary(whiteboard: &WhiteboardSummary) -> String {
    let projects = if whiteboard.projects.is_empty() {
        String::new()
    } else {
        format!(" projects: {}", whiteboard.projects.join(", "))
    };
    format!("{} ({}){projects}", whiteboard.id, whiteboard.name)
}

pub(crate) fn surface(whiteboard: &Whiteboard) -> Vec<String> {
    let mut lines = vec![format!("{} ({})", whiteboard.id, whiteboard.name)];
    if !whiteboard.projects.is_empty() {
        lines.push(format!("projects: {}", whiteboard.projects.join(", ")));
    }
    if !whiteboard.items.is_empty() {
        lines.push(String::new());
        lines.extend(whiteboard.items.iter().map(|item| {
            format!(
                "{} {} {}: {}",
                item.kind.word(),
                item.id,
                item.color.word(),
                item.text.replace('\n', "\\n")
            )
        }));
    }
    if !whiteboard.links.is_empty() {
        lines.push(String::new());
        lines.extend(
            whiteboard
                .links
                .iter()
                .map(|link| format!("{} -> {}", link.from, link.to)),
        );
    }
    lines
}
