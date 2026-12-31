//! The direction of dependencies between Morgan's crates. Cargo only stops what is not declared;
//! this stops what must not be declared.

#![expect(
    clippy::expect_used,
    clippy::indexing_slicing,
    reason = "test helpers fail by panicking"
)]

use std::process::Command;

use serde_json::Value;

/// Crate folders that only one product owns. A new product adds its folder here.
const PRODUCTS: [&str; 1] = ["issues"];

/// What each crate may use of the others, tests aside. A new crate or edge is added here on purpose:
/// this is how the interface stays away from rules and storage. `mi` links the daemon only to run it.
const EDGES: [(&str, &[&str]); 12] = [
    ("morgan-ipc", &[]),
    ("morgan-ui", &[]),
    ("morgan-checks", &[]),
    ("morgan-issues-model", &[]),
    ("morgan-issues-core", &["morgan-issues-model"]),
    (
        "morgan-issues-store",
        &["morgan-issues-core", "morgan-issues-model"],
    ),
    (
        "morgan-issues-workspace",
        &["morgan-issues-core", "morgan-issues-model"],
    ),
    ("morgan-issues-automation", &["morgan-issues-model"]),
    (
        "morgan-issues-daemon",
        &[
            "morgan-ipc",
            "morgan-issues-automation",
            "morgan-issues-core",
            "morgan-issues-model",
            "morgan-issues-store",
            "morgan-issues-workspace",
        ],
    ),
    (
        "morgan-issues-client",
        &["morgan-ipc", "morgan-issues-model"],
    ),
    (
        "morgan-issues-cli",
        &[
            "morgan-ipc",
            "morgan-issues-client",
            "morgan-issues-daemon",
            "morgan-issues-model",
        ],
    ),
    (
        "morgan-issues-app",
        &["morgan-ui", "morgan-issues-client", "morgan-issues-model"],
    ),
];

struct Crate {
    name: String,
    folder: String,
    dependencies: Vec<String>,
}

#[test]
fn shared_never_depends_on_a_product_nor_a_product_on_another() {
    let crates = workspace();
    for from in &crates {
        for to in dependencies_of(from, &crates) {
            let product = PRODUCTS
                .iter()
                .find(|product| to.folder.starts_with(*product));
            let allowed = product.is_none_or(|product| from.folder.starts_with(product));
            assert!(allowed, "{} must not depend on {}", from.name, to.name);
        }
    }
}

#[test]
fn each_crate_uses_only_the_crates_listed_for_it() {
    let crates = workspace();
    for from in &crates {
        let listed = EDGES.iter().find(|(name, _)| *name == from.name);
        let (_, allowed) = listed.expect("every crate is listed in EDGES");
        for to in dependencies_of(from, &crates) {
            assert!(
                allowed.contains(&to.name.as_str()),
                "{} must not depend on {}",
                from.name,
                to.name
            );
        }
    }
}

#[test]
fn every_crate_is_in_the_map_of_the_root_claude_file() {
    let map =
        std::fs::read_to_string(morgan_checks::root().join("CLAUDE.md")).expect("a CLAUDE.md");
    for one in workspace() {
        let folder = one.folder.trim_end_matches("/Cargo.toml");
        assert!(
            map.contains(&format!("`{folder}`")),
            "CLAUDE.md: say what `{folder}` is in its map"
        );
    }
}

#[test]
fn only_morgan_ui_depends_on_gpui_kit_outside_tests() {
    for from in workspace() {
        let uses_kit = from
            .dependencies
            .iter()
            .any(|name| name.starts_with("gpui"));
        assert!(
            !uses_kit || from.name == "morgan-ui",
            "{} depends on GPUI",
            from.name
        );
    }
}

fn dependencies_of<'a>(from: &Crate, crates: &'a [Crate]) -> Vec<&'a Crate> {
    crates
        .iter()
        .filter(|other| from.dependencies.contains(&other.name))
        .collect()
}

/// The workspace's crates with their non-dev dependencies.
fn workspace() -> Vec<Crate> {
    let output = Command::new(env!("CARGO"))
        .args(["metadata", "--format-version", "1", "--no-deps"])
        .current_dir(morgan_checks::root())
        .output()
        .expect("cargo metadata runs");
    let metadata: Value = serde_json::from_slice(&output.stdout).expect("metadata is JSON");
    let root = metadata["workspace_root"]
        .as_str()
        .expect("a root")
        .to_owned();
    let packages = metadata["packages"].as_array().expect("packages");
    packages
        .iter()
        .map(|package| read(package, &root))
        .collect()
}

fn read(package: &Value, root: &str) -> Crate {
    let text = |value: &Value| value.as_str().unwrap_or_default().to_owned();
    let manifest = text(&package["manifest_path"]);
    let folder = manifest
        .trim_start_matches(root)
        .trim_start_matches(['/', '\\']);
    let dependencies = package["dependencies"].as_array().expect("dependencies");
    Crate {
        name: text(&package["name"]),
        folder: folder.to_owned(),
        dependencies: dependencies
            .iter()
            .filter(|dependency| dependency["kind"].as_str() != Some("dev"))
            .map(|dependency| text(&dependency["name"]))
            .collect(),
    }
}
