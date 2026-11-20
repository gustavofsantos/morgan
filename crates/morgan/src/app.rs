//! The desktop app: a Tauri window around the web UI in `ui/`.

use std::sync::{Arc, Mutex};

use std::collections::HashMap;

use base64::{Engine, engine::general_purpose::STANDARD as BASE64};
use morgan_core::{DocChanges, Store};
use serde::{Deserialize, Serialize};

struct AppState {
    store: Arc<Mutex<Store>>,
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

/// Full Automerge bytes of a board and its content docs, base64-encoded.
/// The UI loads these into its own replica.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct BoardSnapshot {
    board_id: String,
    board: String,
    contents: HashMap<String, String>,
}

#[tauri::command]
fn open_default_board(state: tauri::State<'_, AppState>) -> Result<BoardSnapshot, String> {
    let mut store = state.store.lock().map_err(|_| "store lock poisoned".to_owned())?;
    let mut opened = store.open_default_board().map_err(|e| e.to_string())?;
    let contents = opened
        .contents
        .iter_mut()
        .map(|(id, content)| (id.clone(), BASE64.encode(content.tracked_mut().save_full())))
        .collect();
    Ok(BoardSnapshot {
        board_id: opened.board.id().to_owned(),
        board: BASE64.encode(opened.board.tracked_mut().save_full()),
        contents,
    })
}

#[derive(Deserialize)]
struct ReplicaChanges {
    id: String,
    kind: String,
    bytes: String,
}

#[tauri::command]
async fn save_changes(state: tauri::State<'_, AppState>, changes: Vec<ReplicaChanges>) -> Result<(), String> {
    let changes = changes
        .into_iter()
        .map(|change| {
            Ok(DocChanges {
                id: change.id,
                kind: change.kind,
                bytes: BASE64.decode(change.bytes).map_err(|e| e.to_string())?,
            })
        })
        .collect::<Result<Vec<_>, String>>()?;
    let store = Arc::clone(&state.store);
    tauri::async_runtime::spawn_blocking(move || {
        let mut store = store.lock().map_err(|_| "store lock poisoned".to_owned())?;
        store.apply_changes(&changes).map_err(|e| e.to_string())
    }).await.map_err(|e| e.to_string())?
}

pub fn run() -> anyhow::Result<()> {
    let store = Store::open_default()?;
    tauri::Builder::default()
        .manage(AppState { store: Arc::new(Mutex::new(store)) })
        .invoke_handler(tauri::generate_handler![health, open_default_board, save_changes])
        .run(tauri::generate_context!())?;
    Ok(())
}
