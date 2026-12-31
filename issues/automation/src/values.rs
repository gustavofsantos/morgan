//! Whether one value of an automation can be used as what it is.

use morgan_issues_model::NAME_MAX;

/// The name signs what a run writes, so it has to be one a writer may have.
pub(crate) fn cannot_sign(name: &str) -> Vec<String> {
    let name = name.trim();
    let mut found = Vec::new();
    if name.chars().count() > NAME_MAX {
        found.push(format!("the name is longer than {NAME_MAX} characters"));
    }
    if name.eq_ignore_ascii_case("owner") {
        found.push("`owner` is the person's name: pick another".to_owned());
    }
    found
}

/// `HH:MM`, on a 24 hour clock.
pub(crate) fn is_time(text: &str) -> bool {
    let Some((hour, minute)) = text.split_once(':') else {
        return false;
    };
    let within = |part: &str, below: u8| {
        let digits = part.len() == 2 && part.bytes().all(|byte| byte.is_ascii_digit());
        digits && part.parse::<u8>().is_ok_and(|value| value < below)
    };
    within(hour, 24) && within(minute, 60)
}
