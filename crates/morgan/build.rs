fn main() {
    // Only the desktop app needs Tauri's codegen (config, icons, capabilities).
    #[cfg(feature = "gui")]
    tauri_build::build();
}
