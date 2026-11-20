//! The desktop app: a Tauri window around the web UI in `ui/`.

use std::sync::Mutex;

use morgan_core::Store;
use serde::Serialize;

struct AppState {
    store: Mutex<Store>,
}

#[derive(Serialize)]
struct Health {
    version: String,
    store_path: String,
    journal_mode: String,
    schema_version: i64,
}

#[tauri::command]
fn health(state: tauri::State<'_, AppState>) -> Result<Health, String> {
    let store = state.store.lock().map_err(|_| "store lock poisoned".to_owned())?;
    let status = store.status().map_err(|e| e.to_string())?;
    Ok(Health {
        version: morgan_core::VERSION.to_owned(),
        store_path: status.path.display().to_string(),
        journal_mode: status.journal_mode,
        schema_version: status.schema_version,
    })
}

pub fn run() -> anyhow::Result<()> {
    let store = Store::open_default()?;
    tauri::Builder::default()
        .manage(AppState { store: Mutex::new(store) })
        .invoke_handler(tauri::generate_handler![health])
        .run(tauri::generate_context!())?;
    Ok(())
}
