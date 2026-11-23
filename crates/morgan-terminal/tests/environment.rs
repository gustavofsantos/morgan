//! A terminal never inherits the app's own `MORGAN_` variables, and gets a UTF-8 `LANG` when the
//! app has none. Its own test binary: it changes the process environment.

mod common;

use common::{SOON, script};

#[test]
fn the_app_variables_stay_out_and_lang_is_utf8() {
    // SAFETY: the only test in this binary, before any thread reads the environment.
    unsafe {
        std::env::set_var("MORGAN_DATA_DIR", "/home/jun/.local/share/morgan");
        std::env::remove_var("LANG");
    }
    let terminal = script("echo \"data=[$MORGAN_DATA_DIR] lang=[$LANG]\"");
    terminal.wait_exit(SOON).unwrap();
    let text = terminal.screen_text();
    assert!(text.contains("data=[]"), "{text}");
    assert!(text.contains("UTF-8]"), "{text}");
}
