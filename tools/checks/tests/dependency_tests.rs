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

/// What the Issues interface may never depend on: it reaches data through the client.
const HIDDEN_FROM_THE_APP: [&str; 3] = [
    "morgan-issues-core",
    "morgan-issues-store",
    "morgan-issues-daemon",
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
fn the_interface_never_sees_rules_or_storage() {
    let crates = workspace();
    let apps = crates.iter().filter(|c| c.name == "morgan-issues-app");
    for app in apps {
        for name in &app.dependencies {
            assert!(
                !HIDDEN_FROM_THE_APP.contains(&name.as_str()),
                "the app depends on {name}"
            );
        }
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
