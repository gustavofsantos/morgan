#![expect(clippy::unwrap_used, reason = "test helpers fail by panicking")]

use morgan_ui::Assets;
use morgan_ui::kit::AssetSource;

#[test]
fn every_icon_the_components_ask_for_is_phosphor() {
    let lucide: Vec<_> = Assets
        .list("icons/")
        .unwrap()
        .into_iter()
        .filter(|path| !is_phosphor(path))
        .collect();
    assert!(lucide.is_empty(), "no Phosphor icon for: {lucide:?}");
}

/// Phosphor draws filled paths on a 256 grid; Lucide strokes on a 24 grid.
fn is_phosphor(path: &str) -> bool {
    let svg = Assets.load(path).unwrap().unwrap();
    String::from_utf8_lossy(&svg).contains("viewBox=\"0 0 256 256\"")
}
