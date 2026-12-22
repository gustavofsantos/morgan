//! Morgan.app. Holds no data: every command goes to the daemon through `morgan-client`, and the
//! daemon's events come back to the window as `morgan://event` and `morgan://reconnected`.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use morgan_client::{AppClient, ClientEvent, Daemon};
use morgan_protocol::paths::RuntimePaths;
use morgan_protocol::{Command, ErrorBody};
use serde_json::Value;
use tauri::{Emitter, Manager};

/// How often the app checks that it still hears the daemon.
const KEEPALIVE: Duration = Duration::from_secs(1);

struct Morgan(Arc<AppClient>);

#[tauri::command]
async fn request(state: tauri::State<'_, Morgan>, command: Command) -> Result<Value, ErrorBody> {
    state.0.request(command).await
}

/// Saves an export in the person's Downloads folder (their home when there is none) and says
/// where. Only a plain file name is taken, so nothing can be written outside that folder.
#[tauri::command]
fn save_file(name: String, text: String) -> Result<String, String> {
    let path = export_path(&name).ok_or("That file name cannot be used")?;
    std::fs::write(&path, text).map_err(|error| error.to_string())?;
    Ok(path.display().to_string())
}

/// Opens a link of an addendum in the system browser. Only http(s) addresses open, and the
/// address goes to `open` or `xdg-open` as one argument, never through a shell.
#[tauri::command]
fn open_url(url: String) -> Result<(), String> {
    let web = url.starts_with("https://") || url.starts_with("http://");
    if !web || url.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("Only http(s) addresses open in the browser".into());
    }
    let opener = if cfg!(target_os = "macos") {
        "open"
    } else {
        "xdg-open"
    };
    let mut child = std::process::Command::new(opener)
        .arg(&url)
        .spawn()
        .map_err(|error| error.to_string())?;
    std::thread::spawn(move || child.wait());
    Ok(())
}

fn export_path(name: &str) -> Option<PathBuf> {
    let plain = !name.is_empty() && !name.starts_with('.') && !name.contains(['/', '\\']);
    let home = PathBuf::from(std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE"))?);
    let downloads = home.join("Downloads");
    let folder = if downloads.is_dir() { downloads } else { home };
    plain.then(|| folder.join(name))
}

/// The `morgan` binary shipped beside this one (a sidecar), or `MORGAN_BIN`.
fn morgan_binary() -> PathBuf {
    if let Some(path) = std::env::var_os("MORGAN_BIN") {
        return path.into();
    }
    let here = std::env::current_exe().unwrap_or_default();
    here.with_file_name(if cfg!(windows) {
        "morgan.exe"
    } else {
        "morgan"
    })
}

fn client(app: &tauri::AppHandle) -> Result<Arc<AppClient>, String> {
    let daemon = Daemon {
        paths: RuntimePaths::current().ok_or("set HOME or MORGAN_HOME")?,
        program: morgan_binary(),
    };
    let window = app.clone();
    Ok(Arc::new(AppClient::new(daemon, move |event| {
        let _ = match event {
            ClientEvent::Event(event) => window.emit("morgan://event", *event),
            ClientEvent::Work(work) => window.emit("morgan://work", work),
            ClientEvent::Reconnected => window.emit("morgan://reconnected", ()),
        };
    })))
}

/// WebKitGTK puts each glyph on a whole pixel under medium or full hinting, which widens and crowds
/// an unhinted web font like Manrope (titles lose words to the ellipsis, spaces collapse). Slight
/// hinting keeps the font's own spacing, as macOS does, and leaves the person's other font settings.
#[cfg(target_os = "linux")]
fn soften_font_hinting() {
    use gtk::prelude::ObjectExt;
    let Some(settings) = gtk::Settings::default() else {
        return;
    };
    let style: Option<String> = settings.property("gtk-xft-hintstyle");
    if matches!(style.as_deref(), Some("hintmedium" | "hintfull")) {
        settings.set_property("gtk-xft-hintstyle", "hintslight");
    }
}

fn main() {
    tauri::Builder::default()
        // A second launch (a morgan:// link on Linux) focuses this window; deep-link passes the URL on.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .setup(|app| {
            #[cfg(target_os = "linux")]
            soften_font_hinting();
            #[cfg(any(target_os = "linux", debug_assertions))]
            {
                use tauri_plugin_deep_link::DeepLinkExt;
                let _ = app.deep_link().register_all();
            }
            let morgan = client(app.handle())?;
            let keeper = morgan.clone();
            tauri::async_runtime::spawn(async move { keeper.stay_connected(KEEPALIVE).await });
            app.manage(Morgan(morgan));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![request, save_file, open_url])
        .run(tauri::generate_context!())
        .expect("Morgan did not open");
}
