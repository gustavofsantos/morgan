/// The terminal commands the webview may call (#183). Listing them makes each one a permission
/// (`allow-terminal-start`, ...) that `capabilities/default.json` grants to the main window only.
#[cfg(feature = "gui")]
const TERMINAL_COMMANDS: &[&str] = &[
    "terminal_info",
    "terminal_start",
    "terminal_input",
    "terminal_resize",
    "terminal_stop",
    "terminal_preview",
    "terminal_screen",
    "terminal_programs",
    "terminal_detach",
    "terminal_ack",
    "terminal_open_link",
    "terminal_attach",
];

fn main() {
    // Only the desktop app needs Tauri's codegen (config, icons, capabilities).
    #[cfg(feature = "gui")]
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(TERMINAL_COMMANDS)),
    )
    .expect("the Tauri build failed");
}
