//! Rules about the source files themselves.

use std::path::Path;

use morgan_checks::{files, root};

const RUST_FILE_LINES: usize = 250;
const CODE: [&str; 3] = ["shared", "issues", "tools"];

fn is_rust(name: &str) -> bool {
    Path::new(name)
        .extension()
        .is_some_and(|extension| extension == "rs")
}

fn rust_files() -> Vec<(String, String)> {
    CODE.iter().flat_map(|dir| files(dir, is_rust)).collect()
}

#[test]
fn rust_files_stay_small() {
    for (name, text) in rust_files() {
        if name.contains("/tests/") || name.ends_with("_tests.rs") {
            continue;
        }
        let lines = text.lines().count();
        assert!(
            lines <= RUST_FILE_LINES,
            "{name}: {lines} lines; split it by concept"
        );
    }
}

#[test]
fn tests_live_outside_the_production_files() {
    for (name, text) in rust_files() {
        let inline = text
            .lines()
            .any(|line| line.trim() == concat!("#[cfg(", "test)]"));
        assert!(!inline, "{name}: put tests in a tests/ folder");
    }
}

#[test]
fn colours_are_defined_only_in_morgan_ui() {
    let calls = ["rgb(", "rgba(", "hsla(", "hsl("];
    for (name, text) in files("issues", is_rust) {
        for call in calls {
            assert!(!text.contains(call), "{name}: use the theme, not `{call}`");
        }
    }
}

#[test]
fn claude_files_stay_short_and_point_at_real_paths() {
    let found = files(".", |name| name.ends_with("CLAUDE.md"));
    assert_ne!(found, [], "no CLAUDE.md found");
    for (name, text) in found {
        let name = name.trim_start_matches("./");
        let lines = text.lines().count();
        let limit = if name == "shared/ui/CLAUDE.md" {
            120
        } else {
            80
        };
        assert!(
            lines <= limit,
            "{name}: {lines} lines, the limit is {limit}"
        );
        for path in quoted_paths(&text) {
            assert!(exists_near(name, path), "{name}: `{path}` does not exist");
        }
    }
}

/// Text in backticks that names a file or folder of the repository: it has a `/` and no spaces.
fn quoted_paths(text: &str) -> impl Iterator<Item = &str> {
    text.split('`').skip(1).step_by(2).filter(|quoted| {
        quoted.contains('/')
            && !quoted.ends_with('/')
            && !quoted.contains([' ', '*', '<', ':', '~', '$'])
    })
}

/// A path is read from the root or from the folder of the file that names it.
fn exists_near(file: &str, path: &str) -> bool {
    let root = root();
    let folder = root.join(file);
    let folder = folder.parent().unwrap_or(&root);
    root.join(path).exists() || folder.join(path).exists()
}

#[test]
fn filled_buttons_come_from_morgan_ui() {
    for (name, text) in files("issues", is_rust) {
        for call in [".primary()", ".danger()"] {
            assert!(
                !text.contains(call),
                "{name}: use `morgan_ui::button`, not `{call}`"
            );
        }
    }
}
