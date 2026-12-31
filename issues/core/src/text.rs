//! What a person or an agent may type.

use crate::CoreError;
pub(crate) use morgan_issues_model::{BODY_MAX, NAME_MAX, TITLE_MAX};

pub(crate) const RULE_MAX: usize = 300;
/// A ready reply goes on a button.
pub(crate) const ANSWER_MAX: usize = 80;
pub(crate) const ANSWERS_MAX: usize = 5;

/// Trimmed, not empty, at most `max` characters.
pub(crate) fn required(what: &str, text: &str, max: usize) -> Result<String, CoreError> {
    let text = optional(what, text, max)?;
    if text.is_empty() {
        return Err(CoreError::Invalid(format!("{what} is empty")));
    }
    Ok(text)
}

/// Trimmed, at most `max` characters.
pub(crate) fn optional(what: &str, text: &str, max: usize) -> Result<String, CoreError> {
    let text = text.trim();
    if text.chars().count() > max {
        return Err(CoreError::Invalid(format!(
            "{what} is longer than {max} characters"
        )));
    }
    Ok(text.to_owned())
}

/// Replaces `field` when a new value was given.
pub(crate) fn patch(
    field: &mut String,
    what: &str,
    value: Option<&str>,
    max: usize,
) -> Result<(), CoreError> {
    if let Some(value) = value {
        *field = optional(what, value, max)?;
    }
    Ok(())
}
