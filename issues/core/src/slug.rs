/// `Needs me` becomes `needs-me`; a slug already taken gets a number.
pub(crate) fn slug<'a>(name: &str, taken: impl Iterator<Item = &'a str>) -> String {
    let words: Vec<String> = name
        .split(|c: char| !c.is_alphanumeric())
        .filter(|word| !word.is_empty())
        .map(str::to_lowercase)
        .collect();
    let base = if words.is_empty() {
        "item".to_owned()
    } else {
        words.join("-")
    };
    let taken: Vec<&str> = taken.collect();
    let mut candidate = base.clone();
    let mut number = 2;
    while taken.contains(&candidate.as_str()) {
        candidate = format!("{base}-{number}");
        number += 1;
    }
    candidate
}
