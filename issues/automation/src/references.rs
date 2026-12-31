//! The `{Name}` a text quotes an agent step's answer by.

/// Every name quoted in the text.
pub(crate) fn quoted(text: &str) -> Vec<&str> {
    text.split('{')
        .skip(1)
        .filter_map(|after| after.split_once('}'))
        .map(|(name, _)| name)
        .filter(|name| !name.is_empty() && !name.contains('\n'))
        .collect()
}
