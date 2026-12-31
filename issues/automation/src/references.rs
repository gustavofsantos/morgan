//! The `{Name}` a text quotes an agent step's answer by.

/// Every name quoted in the text. Braces that hold no name, as in `{print $1}` or a JSON object,
/// and a shell's `${HOME}`, quote nothing.
pub(crate) fn quoted(text: &str) -> Vec<&str> {
    let mut names = Vec::new();
    let mut before = "";
    for (index, part) in text.split('{').enumerate() {
        if index > 0
            && !before.ends_with('$')
            && let Some((name, _)) = part.split_once('}')
            && is_name(name)
        {
            names.push(name);
        }
        before = part;
    }
    names
}

/// What an agent step may be called, so that it can be quoted.
pub(crate) fn is_name(text: &str) -> bool {
    let fine = |letter: char| letter.is_alphanumeric() || " -_".contains(letter);
    !text.trim().is_empty() && text.chars().all(fine)
}
