use jiff::civil::{DateTime, date};
use morgan_ui::{label, when};

fn at(year: i16, month: i8, day: i8) -> DateTime {
    date(year, month, day).at(9, 5, 0, 0)
}

#[test]
fn a_moment_reads_by_how_long_ago_it_was() {
    let now = at(2026, 12, 23);
    assert_eq!(label(at(2026, 12, 23), now), "09:05");
    assert_eq!(label(at(2026, 12, 22), now), "Yesterday");
    assert_eq!(label(at(2026, 12, 18), now), "Friday");
    assert_eq!(label(at(2026, 12, 1), now), "1 Dec");
    assert_eq!(label(at(2025, 12, 1), now), "1 Dec 2025");
}

#[test]
fn a_stored_moment_is_read_on_this_clock() {
    assert!(when(0).ends_with("1969") || when(0).ends_with("1970"));
}
