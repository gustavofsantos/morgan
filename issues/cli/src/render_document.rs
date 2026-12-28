//! Documents as text.

use morgan_issues_model::{DocumentSummary, DocumentView};

use crate::render::card_line;

pub(crate) fn documents(all: &[DocumentSummary]) -> Vec<String> {
    if all.is_empty() {
        return vec!["no documents".to_owned()];
    }
    all.iter()
        .map(|document| {
            let projects = if document.projects.is_empty() {
                String::new()
            } else {
                format!(" projects: {}", document.projects.join(", "))
            };
            format!("{} {}{projects}", document.id, document.title)
        })
        .collect()
}

pub(crate) fn document(view: &DocumentView) -> Vec<String> {
    let document = &view.document;
    let mut lines = vec![format!("{} {}", document.id, document.title)];
    if !document.projects.is_empty() {
        lines.push(format!("projects: {}", document.projects.join(", ")));
    }
    if !view.issues.is_empty() {
        lines.push("issues:".to_owned());
        lines.extend(
            view.issues
                .iter()
                .map(|named| format!("- {} ({})", card_line(&named.card), named.card.column)),
        );
    }
    if !document.body.is_empty() {
        lines.extend([String::new(), document.body.clone()]);
    }
    lines
}
