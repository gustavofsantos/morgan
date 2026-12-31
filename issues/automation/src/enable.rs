//! Turning an automation on or off, by the `enabled` line of its file: the rest is left as written.

use crate::parse::parse;

/// # Errors
/// When the line cannot be set without rewriting the file.
pub(crate) fn set_enabled(yaml: &str, on: bool) -> Result<String, String> {
    let line = format!("enabled: {on}");
    let mut lines: Vec<&str> = yaml.lines().collect();
    if let Some(found) = lines.iter_mut().find(|one| one.starts_with("enabled:")) {
        *found = &line;
    } else {
        let after = lines.iter().position(|one| one.starts_with("name:"));
        let place = after.map_or(0, |place| place + 1);
        lines.insert(place, &line);
    }
    let mut edited = lines.join("\n");
    edited.push('\n');
    if parse(&edited).is_ok_and(|automation| automation.enabled == on) {
        return Ok(edited);
    }
    Err(format!("edit its file and write `{line}` there"))
}
