fn main() {
    // Declares the app's own commands so capabilities/default.json can allow them.
    let manifest = tauri_build::AppManifest::new().commands(&["request", "save_file", "open_url"]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest))
        .expect("tauri build");
}
