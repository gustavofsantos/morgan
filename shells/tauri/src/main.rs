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
        paths: RuntimePaths::current().ok_or("defina HOME ou MORGAN_HOME")?,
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
        .invoke_handler(tauri::generate_handler![request])
        .run(tauri::generate_context!())
        .expect("o Morgan não abriu");
}
