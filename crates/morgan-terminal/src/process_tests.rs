//! Reading a process's state and session, and the guard that keeps a sweep off the app.

use crate::process::{led_session, name, parse_stat};

#[test]
fn a_stat_line_gives_state_and_session() {
    let stat = "4242 (bash) S 4200 4242 4242 34816 4242 4194560 1 0 0 0";
    assert_eq!(parse_stat(stat), Some(('S', 4242)));
    // A name with spaces and parentheses.
    let odd = "77 (my (odd) prog) Z 1 77 70 0 -1";
    assert_eq!(parse_stat(odd), Some(('Z', 70)));
    assert_eq!(parse_stat("garbage"), None);
    assert_eq!(parse_stat("1 (x) S 0"), None);
}

#[test]
fn the_app_never_leads_a_session_a_sweep_may_reach() {
    let own = i32::try_from(std::process::id()).unwrap();
    assert_eq!(led_session(own), None);
    assert_eq!(led_session(1), None);
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
#[test]
fn a_process_has_a_name() {
    let own = i32::try_from(std::process::id()).unwrap();
    assert!(name(own).is_some_and(|name| !name.is_empty()));
}
