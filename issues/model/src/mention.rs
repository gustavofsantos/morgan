//! The issues a text names.

use std::ops::Range;

use crate::{IssueKey, KEY_PREFIX};

/// Where each issue key is written in the text, such as `MOR-28`, in order. A key inside a longer
/// word, such as `XMOR-2`, is not one.
#[must_use]
pub fn mentions(text: &str) -> Vec<(Range<usize>, IssueKey)> {
    let prefix = format!("{KEY_PREFIX}-");
    let mut found = Vec::new();
    for (start, _) in text.match_indices(&prefix) {
        let joined = text
            .get(..start)
            .and_then(|before| before.chars().next_back())
            .is_some_and(char::is_alphanumeric);
        let after = text.get(start + prefix.len()..).unwrap_or_default();
        let digits: String = after.chars().take_while(char::is_ascii_digit).collect();
        let trailing = after
            .chars()
            .nth(digits.len())
            .is_some_and(char::is_alphanumeric);
        if let Ok(number) = digits.parse()
            && !joined
            && !trailing
        {
            let end = start + prefix.len() + digits.len();
            found.push((start..end, IssueKey(number)));
        }
    }
    found
}
