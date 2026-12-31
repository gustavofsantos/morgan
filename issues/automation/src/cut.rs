//! A long text made to fit. Both ends are kept: an answer starts with what it found and a failed
//! command ends with why.

const MARK: &str = "\n[… cut …]\n";

/// At most `max` characters.
pub(crate) fn cut(text: &str, max: usize) -> String {
    let long = text.chars().count();
    if long <= max {
        return text.to_owned();
    }
    let kept = max.saturating_sub(MARK.chars().count());
    let head = kept / 2;
    let start: String = text.chars().take(head).collect();
    let end: String = text.chars().skip(long - (kept - head)).collect();
    format!("{start}{MARK}{end}")
}
