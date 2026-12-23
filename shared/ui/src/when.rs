//! A moment as a list shows it: the clock today, then a word, a weekday, a date.

use jiff::Timestamp;
use jiff::civil::DateTime;
use jiff::tz::TimeZone;

/// For a moment in milliseconds since 1970, on this computer's clock.
#[must_use]
pub fn when(at_ms: u64) -> String {
    let millis = i64::try_from(at_ms).unwrap_or(i64::MAX);
    let at = Timestamp::from_millisecond(millis).unwrap_or(Timestamp::UNIX_EPOCH);
    let clock = |moment: Timestamp| TimeZone::system().to_datetime(moment);
    label(clock(at), clock(Timestamp::now()))
}

/// The words for `at`, read at `now`.
#[must_use]
pub fn label(at: DateTime, now: DateTime) -> String {
    let ago = at.date().duration_until(now.date()).as_hours() / 24;
    let format = match ago {
        0 => "%H:%M",
        1 => return "Yesterday".to_owned(),
        2..7 => "%A",
        _ if at.year() == now.year() => "%-d %b",
        _ => "%-d %b %Y",
    };
    at.strftime(format).to_string()
}
