//! Whether a file has comments: they are lost when the window writes it again.

/// A `#` that starts a comment: at the start of a line or after a space, outside quotes and outside
/// the text of a `|` or `>` block.
pub(crate) fn has_comments(yaml: &str) -> bool {
    // The indentation of the line that opened a block of text.
    let mut block = None;
    let mut quote = None;
    for line in yaml.lines() {
        let indent = line.len() - line.trim_start().len();
        if let Some(opened) = block {
            if line.trim().is_empty() || indent > opened {
                continue;
            }
            block = None;
        }
        let mut before = ' ';
        let mut escaped = false;
        for letter in line.chars() {
            match quote {
                Some(open) if letter == open && !escaped => quote = None,
                Some(open) => escaped = open == '"' && letter == '\\' && !escaped,
                None if letter == '#' && before.is_whitespace() => return true,
                // A quote opens a text only where a value can start.
                None if matches!(letter, '"' | '\'') && " [{,".contains(before) => {
                    quote = Some(letter);
                }
                None => {}
            }
            before = letter;
        }
        let end = line.trim_end().trim_end_matches(['-', '+']);
        if quote.is_none() && (end.ends_with(": |") || end.ends_with(": >")) {
            block = Some(indent);
        }
    }
    false
}
