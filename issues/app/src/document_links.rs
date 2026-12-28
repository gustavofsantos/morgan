//! The text as read: each issue it names becomes a link that says what it is and where it stands.

use morgan_issues_model::{NamedIssue, mentions};

/// The Markdown with every known issue key turned into a link to it.
pub(crate) fn linked(body: &str, issues: &[NamedIssue]) -> String {
    let mut text = String::new();
    let mut done = 0;
    for (range, key) in mentions(body) {
        let Some(named) = issues.iter().find(|named| named.card.key == key) else {
            continue;
        };
        text.push_str(body.get(done..range.start).unwrap_or_default());
        let title = named.card.title.replace(['[', ']'], "");
        let column = &named.column;
        let link = [
            "[",
            &key.to_string(),
            " ",
            &title,
            " · ",
            column,
            "](mi://issue/",
            &key.to_string(),
            ")",
        ];
        for part in link {
            text.push_str(part);
        }
        done = range.end;
    }
    text.push_str(body.get(done..).unwrap_or_default());
    text
}
