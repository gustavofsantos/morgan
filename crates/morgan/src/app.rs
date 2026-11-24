//! The desktop app: a Tauri window around the web UI in `ui/`.

use std::sync::Mutex;

use std::collections::HashMap;

use base64::{Engine, engine::general_purpose::STANDARD as BASE64};
use morgan_core::Store;
use morgan_core::board::OpenedBoard;
pub(crate) use morgan_core::board_log::{BoardOp, HistoryPage, OpInput, SeqRange};
pub(crate) use morgan_core::item_tags::ItemTag;
pub(crate) use morgan_core::settings::SettingsUpdate;
use morgan_core::settings::{self, SettingsView};
pub(crate) use morgan_core::tags::{TagNode, TagRef, TaggedItem};
use serde::{Deserialize, Serialize};

pub(crate) use morgan_tools::{BoardInfo, DocPresence, PublishPresence};

#[cfg(feature = "gui")]
#[path = "app_connections.rs"]
mod connections;

#[path = "app_blobs.rs"]
mod blobs;
#[cfg(all(debug_assertions, feature = "dev-browser"))]
#[path = "app_dev_runs.rs"]
pub(crate) mod dev_runs;
#[path = "app_history.rs"]
mod history;
#[path = "app_knowledge.rs"]
mod knowledge;
#[path = "app_run_stream.rs"]
pub(crate) mod run_stream;
#[path = "app_runs.rs"]
pub(crate) mod runs;
#[path = "app_sessions.rs"]
mod sessions;
#[path = "app_tags.rs"]
mod tags;
#[path = "app_terminal_host.rs"]
pub(crate) mod terminal_host;
#[path = "app_terminals.rs"]
mod terminals;
pub(crate) use blobs::BlobData;
pub(crate) use knowledge::{KnowledgeArgs, PlacedNodeInfo};
pub(crate) use morgan_core::changes::{ActiveWriter, TurnChanges, TurnSummary};
pub(crate) use morgan_core::conflicts::BlockConflict;
pub(crate) use morgan_core::knowledge::KnowledgeItem;
pub(crate) use morgan_core::library::BoardCount;
pub(crate) use morgan_core::removal::RemovedItem;
pub(crate) use morgan_core::revert::TurnRevert;
pub(crate) use sessions::SessionInfo;
pub(crate) use terminal_host::TerminalPreview;
pub(crate) use terminal_host::lifecycle::TerminalProgram;
pub(crate) use terminals::{TerminalDefaults, TerminalInfo};

/// The store and the core's copy of the open board share one lock, so a save
/// never sees a board from a different open.
pub(crate) struct AppState {
    core: Mutex<Core>,
    /// Fans the run events of every session out to the UI.
    hub: std::sync::Arc<morgan_agent::events::RunHub>,
    /// Starts, queues and stops the runs of sessions.
    runs: std::sync::Arc<runs::RunManager>,
    /// Runs the terminals and the views attached to them (never in `morgan mcp`, #180).
    terminal_host: terminal_host::TerminalHost,
    /// Where the settings file is; captured once so tests and the dev server can point elsewhere.
    settings_env: morgan_core::settings::Env,
}

struct Core {
    store: Store,
    opened: Option<OpenedBoard>,
    polls: PollSummary,
}

/// The UI polls every 250 ms. Ticks are counted, not logged; one summary event per window.
struct PollSummary {
    window_start: std::time::Instant,
    ticks: u64,
    applies: u64,
}

const POLL_SUMMARY_WINDOW: std::time::Duration = std::time::Duration::from_secs(60);

impl PollSummary {
    fn new() -> Self {
        Self {
            window_start: std::time::Instant::now(),
            ticks: 0,
            applies: 0,
        }
    }

    fn record(&mut self, applied: bool) {
        self.ticks += 1;
        self.applies += u64::from(applied);
        if self.window_start.elapsed() >= POLL_SUMMARY_WINDOW {
            tracing::info!(ticks = self.ticks, applies = self.applies, "poll.summary");
            *self = Self::new();
        }
    }
}

fn lock(state: &AppState) -> Result<std::sync::MutexGuard<'_, Core>, String> {
    state
        .core
        .lock()
        .map_err(|_| "store lock poisoned".to_owned())
}

#[derive(Serialize)]
pub(crate) struct Health {
    version: String,
    store_path: String,
    journal_mode: String,
    schema_version: i64,
}

fn health_of(state: &AppState) -> Result<Health, String> {
    let core = lock(state)?;
    let status = core.store.status().map_err(|e| e.to_string())?;
    Ok(Health {
        version: morgan_core::VERSION.to_owned(),
        store_path: status.path.display().to_string(),
        journal_mode: status.journal_mode,
        schema_version: status.schema_version,
    })
}

/// Opens `board_id`, or the launch board when it is `None`, for the scene store: its records and
/// content docs. Opening a named board makes it the launch board next time
/// (`meta.default_board`). A board still on Automerge moves onto the op log first.
fn open_board_snapshot(
    state: &AppState,
    board_id: Option<&str>,
) -> Result<BoardRecordsSnapshot, String> {
    let mut core = lock(state)?;
    let board_id = match board_id {
        Some(id) => {
            core.store.set_last_opened(id).map_err(|e| e.to_string())?;
            id.to_owned()
        }
        None => core.store.default_board().map_err(|e| e.to_string())?,
    };
    let (records, opened) = core
        .store
        .open_op_board(&board_id)
        .map_err(|e| e.to_string())?;
    core.opened = Some(opened);
    Ok(records_snapshot(records))
}

fn records_snapshot(records: morgan_core::board_log::BoardRecords) -> BoardRecordsSnapshot {
    let contents = records
        .contents
        .iter()
        .map(|(id, bytes)| (id.clone(), BASE64.encode(bytes)))
        .collect();
    BoardRecordsSnapshot {
        board_id: records.board_id,
        records: records.records,
        contents,
        cursor: records.cursor,
    }
}

/// New Automerge changes from the UI replica for one doc, base64-encoded
/// incremental bytes (`saveSince`).
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DocChanges {
    doc_id: String,
    changes: String,
}

/// Applies the UI's new changes to the core's copy and stores them in one
/// transaction. Async so Tauri runs it off the main thread: the store may wait
/// up to its busy timeout while `morgan mcp` writes.
fn save(state: &AppState, docs: Vec<DocChanges>) -> Result<(), String> {
    let mut changes = Vec::with_capacity(docs.len());
    for doc in docs {
        let bytes = BASE64
            .decode(&doc.changes)
            .map_err(|e| format!("doc {}: {e}", doc.doc_id))?;
        changes.push((doc.doc_id, bytes));
    }
    let mut core = lock(state)?;
    let Core { store, opened, .. } = &mut *core;
    let opened = opened.as_mut().ok_or("no board is open")?;
    store
        .apply_changes(opened, &changes)
        .map_err(|e| e.to_string())
}

#[derive(Serialize)]
pub(crate) struct BoardUpdates {
    cursor: i64,
    docs: Vec<DocChanges>,
    /// Record ops of the board after the cursor (`board_log`); empty until boards are migrated.
    ops: Vec<BoardOp>,
}

/// A board read from its op log: records, and the base64 Automerge bytes of its content docs.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct BoardRecordsSnapshot {
    board_id: String,
    records: std::collections::BTreeMap<String, morgan_core::board_log::Record>,
    contents: HashMap<String, String>,
    cursor: i64,
}

fn poll(state: &AppState, board_id: &str, cursor: i64) -> Result<BoardUpdates, String> {
    let mut core = lock(state)?;
    let Core {
        store,
        opened,
        polls,
    } = &mut *core;
    let opened = opened
        .as_mut()
        .filter(|board| board.board.id() == board_id)
        .ok_or("board is no longer open")?;
    let updates = store
        .poll_board_changes(opened, cursor)
        .map_err(|e| e.to_string())?;
    polls.record(!updates.docs.is_empty());
    let docs = updates
        .docs
        .into_iter()
        .map(|(doc_id, bytes)| DocChanges {
            doc_id,
            changes: BASE64.encode(bytes),
        })
        .collect();
    Ok(BoardUpdates {
        cursor: updates.cursor,
        docs,
        ops: updates.ops,
    })
}

/// One UI log line or measure, forwarded by the dev UI.
#[derive(Deserialize)]
pub(crate) struct UiEvent {
    #[cfg(feature = "dev-telemetry")]
    name: String,
    #[cfg(feature = "dev-telemetry")]
    #[serde(default)]
    fields: serde_json::Map<String, serde_json::Value>,
}

fn log_telemetry(_state: &AppState, events: Vec<UiEvent>) -> Result<(), String> {
    #[cfg(feature = "dev-telemetry")]
    for event in events {
        let fields = serde_json::Value::Object(event.fields).to_string();
        tracing::info!(target: "ui", fields = fields.as_str(), "{}", event.name);
    }
    #[cfg(not(feature = "dev-telemetry"))]
    let _ = events;
    Ok(())
}

// This table generates both Tauri handlers and browser routes.
macro_rules! app_commands {
    ($consumer:ident) => {
        $consumer! {
            health() -> Health,
            open_default_board() -> BoardRecordsSnapshot,
            open_board(board_id: String) -> BoardRecordsSnapshot,
            list_boards() -> Vec<BoardInfo>,
            create_board(title: String) -> BoardInfo,
            rename_board(board_id: String, title: String) -> BoardInfo,
            set_board_pinned(board_id: String, pinned: bool) -> BoardInfo,
            set_board_archived(board_id: String, archived: bool) -> BoardInfo,
            duplicate_board(board_id: String) -> BoardInfo,
            save_changes(docs: Vec<DocChanges>) -> (),
            poll_board_changes(board_id: String, cursor: i64) -> BoardUpdates,
            write_board_ops(board_id: String, batch_id: String, ops: Vec<OpInput>) -> SeqRange,
            open_board_records(board_id: String, at_seq: Option<i64>) -> BoardRecordsSnapshot,
            board_history(board_id: String, limit: Option<usize>, before: Option<i64>) -> HistoryPage,
            restore_board_version(board_id: String, at_seq: i64) -> Option<SeqRange>,
            read_blob(hash: String) -> BlobData,
            latest_change_seq() -> i64,
            other_board_count(doc_id: String, board_id: String) -> usize,
            read_doc_presence(doc_id: String) -> Vec<DocPresence>,
            publish_doc_presence(cursor: PublishPresence) -> (),
            telemetry_log(events: Vec<UiEvent>) -> (),
            read_settings() -> SettingsState,
            update_settings(update: SettingsUpdate) -> SettingsState,
            poll_settings(revision: String) -> Option<SettingsState>,
            tags_tree() -> Vec<TagNode>,
            create_tag(parent_id: Option<String>, name: String) -> String,
            rename_tag(tag_id: String, name: String) -> (),
            move_tag(tag_id: String, parent_id: Option<String>) -> (),
            archive_tag(tag_id: String) -> (),
            merge_tag(from_id: String, into_id: String) -> (),
            apply_tag(target_id: String, tag_id: String) -> (),
            remove_tag(target_id: String, tag_id: String) -> (),
            tag_items(tag_id: String) -> Vec<TaggedItem>,
            tags_of(target_id: String) -> Vec<TagRef>,
            untagged_items() -> Vec<TaggedItem>,
            item_tags() -> Vec<ItemTag>,
            knowledge(query: KnowledgeArgs) -> Vec<KnowledgeItem>,
            place_content(board_id: String, content_id: String) -> PlacedNodeInfo,
            board_counts() -> Vec<BoardCount>,
            removed_items(board_id: String) -> Vec<RemovedItem>,
            restore_node(board_id: String, node_id: String) -> (),
            create_session(title: String) -> SessionInfo,
            terminal_defaults() -> TerminalDefaults,
            create_terminal(folder: String, cols: u16, rows: u16) -> TerminalInfo,
            terminal_info(terminal_id: String) -> TerminalInfo,
            terminal_start(terminal_id: String, cols: u16, rows: u16) -> TerminalInfo,
            terminal_input(terminal_id: String, data: String, binary: bool) -> (),
            terminal_resize(terminal_id: String, cols: u16, rows: u16) -> (),
            terminal_stop(terminal_id: String) -> TerminalInfo,
            terminal_preview(terminal_id: String) -> TerminalPreview,
            terminal_screen(terminal_id: String) -> Option<String>,
            terminal_programs(terminal_ids: Vec<String>) -> Vec<TerminalProgram>,
            terminal_detach(subscription_id: String) -> (),
            terminal_ack(subscription_id: String, chunks: u32) -> (),
            terminal_open_link(url: String) -> (),
            session_summaries(ids: Vec<String>) -> Vec<SessionInfo>,
            running_session_count() -> usize,
            send_session_message(session_id: String, text: String) -> (),
            retry_session(session_id: String) -> (),
            stop_session(session_id: String) -> (),
            session_turns(session_id: String) -> Vec<TurnSummary>,
            turn_changes(session_id: String, turn: i64) -> TurnChanges,
            revert_turn(session_id: String, turn: i64) -> TurnRevert,
            active_writers() -> Vec<ActiveWriter>,
            doc_conflicts(doc_id: String) -> Vec<BlockConflict>,
            keep_both_versions(doc_id: String, conflict_id: String) -> (),
            dismiss_conflict(doc_id: String, conflict_id: String) -> (),
        }
    };
}
#[cfg(all(debug_assertions, feature = "dev-browser"))]
pub(crate) use app_commands;

impl AppState {
    #[cfg(all(debug_assertions, feature = "dev-browser"))]
    pub(crate) fn new(store: Store, settings_env: settings::Env) -> Self {
        app_state(store, settings_env)
    }
    pub(crate) fn health(&self) -> Result<Health, String> {
        health_of(self)
    }
    pub(crate) fn open_default_board(&self) -> Result<BoardRecordsSnapshot, String> {
        open_board_snapshot(self, None)
    }
    pub(crate) fn open_board(&self, board_id: String) -> Result<BoardRecordsSnapshot, String> {
        open_board_snapshot(self, Some(&board_id))
    }
    pub(crate) fn list_boards(&self) -> Result<Vec<BoardInfo>, String> {
        let core = lock(self)?;
        let boards = core.store.list_boards().map_err(|e| e.to_string())?;
        Ok(boards.into_iter().map(BoardInfo::from).collect())
    }
    pub(crate) fn create_board(&self, title: String) -> Result<BoardInfo, String> {
        let mut core = lock(self)?;
        let board_id = core
            .store
            .create_op_board(&title)
            .map_err(|e| e.to_string())?;
        board_info(&core.store, &board_id)
    }
    pub(crate) fn rename_board(
        &self,
        board_id: String,
        title: String,
    ) -> Result<BoardInfo, String> {
        edit_board_info(self, &board_id, |store| {
            store.rename_board(&board_id, &title)
        })
    }
    pub(crate) fn set_board_pinned(
        &self,
        board_id: String,
        pinned: bool,
    ) -> Result<BoardInfo, String> {
        edit_board_info(self, &board_id, |store| store.pin_board(&board_id, pinned))
    }
    pub(crate) fn set_board_archived(
        &self,
        board_id: String,
        archived: bool,
    ) -> Result<BoardInfo, String> {
        edit_board_info(self, &board_id, |store| {
            store.archive_board(&board_id, archived)
        })
    }
    pub(crate) fn duplicate_board(&self, board_id: String) -> Result<BoardInfo, String> {
        let mut core = lock(self)?;
        let summary = core
            .store
            .duplicate_board(&board_id)
            .map_err(|e| e.to_string())?;
        Ok(BoardInfo::from(summary))
    }
    pub(crate) fn save_changes(&self, docs: Vec<DocChanges>) -> Result<(), String> {
        save(self, docs)
    }
    /// The newest `doc_changes` sequence. Home polls it: a change from any writer, MCP included, moves it.
    pub(crate) fn latest_change_seq(&self) -> Result<i64, String> {
        lock(self)?
            .store
            .latest_change_seq()
            .map_err(|error| error.to_string())
    }
    pub(crate) fn poll_board_changes(
        &self,
        board_id: String,
        cursor: i64,
    ) -> Result<BoardUpdates, String> {
        poll(self, &board_id, cursor)
    }
    /// Writes one batch of record ops. The app's own writes are attributed to the person.
    pub(crate) fn write_board_ops(
        &self,
        board_id: String,
        batch_id: String,
        ops: Vec<OpInput>,
    ) -> Result<SeqRange, String> {
        lock(self)?
            .store
            .write_board_ops(&board_id, &batch_id, &ops)
            .map_err(|error| error.to_string())
    }
    pub(crate) fn open_board_records(
        &self,
        board_id: String,
        at_seq: Option<i64>,
    ) -> Result<BoardRecordsSnapshot, String> {
        // The latest state opens the board (the app polls it next); a past seq is a read only.
        let Some(at_seq) = at_seq else {
            return open_board_snapshot(self, Some(&board_id));
        };
        let records = lock(self)?
            .store
            .open_board_records(&board_id, Some(at_seq))
            .map_err(|error| error.to_string())?;
        Ok(records_snapshot(records))
    }
    pub(crate) fn other_board_count(
        &self,
        doc_id: String,
        board_id: String,
    ) -> Result<usize, String> {
        lock(self)?
            .store
            .other_board_count(&doc_id, &board_id)
            .map_err(|error| error.to_string())
    }
    pub(crate) fn read_doc_presence(&self, doc_id: String) -> Result<Vec<DocPresence>, String> {
        lock(self)?
            .store
            .presence(&doc_id)
            .map(|cursors| cursors.into_iter().map(DocPresence::from).collect())
            .map_err(|error| error.to_string())
    }

    pub(crate) fn publish_doc_presence(&self, cursor: PublishPresence) -> Result<(), String> {
        lock(self)?
            .store
            .put_presence(&cursor.into())
            .map_err(|error| error.to_string())
    }

    pub(crate) fn read_settings(&self) -> Result<SettingsState, String> {
        settings_state(self)
    }

    pub(crate) fn update_settings(&self, update: SettingsUpdate) -> Result<SettingsState, String> {
        let path = settings::config_path(&self.settings_env).map_err(|e| e.to_string())?;
        settings::update(&path, &update).map_err(|e| e.to_string())?;
        settings_state(self)
    }

    /// `None` while the file is unchanged since `revision`; the UI polls this to follow
    /// hand edits and `morgan mcp` writes.
    pub(crate) fn poll_settings(&self, revision: String) -> Result<Option<SettingsState>, String> {
        let path = settings::config_path(&self.settings_env).map_err(|e| e.to_string())?;
        if settings::revision(&path) == revision {
            return Ok(None);
        }
        settings_state(self).map(Some)
    }

    pub(crate) fn telemetry_log(&self, events: Vec<UiEvent>) -> Result<(), String> {
        log_telemetry(self, events)
    }

    #[cfg(all(debug_assertions, feature = "dev-browser"))]
    pub(crate) fn reset_fixture(
        &self,
        fixture: morgan_core::dev_fixture::Fixture,
    ) -> Result<String, String> {
        let mut core = lock(self)?;
        let opened =
            morgan_core::dev_fixture::reset(&mut core.store, fixture).map_err(|e| e.to_string())?;
        core.opened = None;
        Ok(opened.board.id().to_owned())
    }
}

#[cfg(feature = "gui")]
macro_rules! register_commands {
    ($($name:ident($($arg:ident: $ty:ty),*) -> $result:ty),* $(,)?) => {
        $(#[tauri::command]
        async fn $name(state: tauri::State<'_, AppState>, $($arg: $ty),*) -> Result<$result, String> {
            state.$name($($arg),*)
        })*
        fn register(builder: tauri::Builder<tauri::Wry>) -> tauri::Builder<tauri::Wry> {
            builder.invoke_handler(tauri::generate_handler![$($name,)* connections::chatgpt_connection, quit_app, run_stream::channel::subscribe_session, run_stream::channel::unsubscribe_session, terminal_host::channel::terminal_attach])
        }
    };
}
#[cfg(feature = "gui")]
app_commands!(register_commands);

/// Settings plus the file revision to poll against. Field names stay snake_case,
/// like the TOML keys and the `morgan mcp` tools.
#[derive(Serialize)]
pub(crate) struct SettingsState {
    #[serde(flatten)]
    view: SettingsView,
    revision: String,
}

fn settings_state(state: &AppState) -> Result<SettingsState, String> {
    let active = lock(state)?.store.status().map_err(|e| e.to_string())?.path;
    let active = active.parent().unwrap_or(&active);
    let view = settings::view(&state.settings_env, active).map_err(|e| e.to_string())?;
    let revision = settings::revision(&view.path);
    Ok(SettingsState { view, revision })
}

fn board_info(store: &Store, board_id: &str) -> Result<BoardInfo, String> {
    store
        .board_summary(board_id)
        .map(BoardInfo::from)
        .map_err(|e| e.to_string())
}

/// Applies one board edit and returns the board as it is now. The open board's copy in the
/// core catches up through the change log on the next poll, like an `morgan mcp` edit.
fn edit_board_info(
    state: &AppState,
    board_id: &str,
    edit: impl FnOnce(&mut Store) -> morgan_core::Result<()>,
) -> Result<BoardInfo, String> {
    let mut core = lock(state)?;
    edit(&mut core.store).map_err(|e| e.to_string())?;
    board_info(&core.store, board_id)
}

fn app_state(store: Store, settings_env: settings::Env) -> AppState {
    let driver = default_driver(&store);
    app_state_with(store, settings_env, driver)
}

/// Where runs get their model: the scripted one when `MORGAN_AGENT_PROVIDER=fake` in a dev
/// build, otherwise the selected ChatGPT connection.
fn default_driver(store: &Store) -> std::sync::Arc<dyn runs::RunDriver> {
    #[cfg(all(debug_assertions, feature = "dev-browser"))]
    if std::env::var("MORGAN_AGENT_PROVIDER").as_deref() == Ok("fake") {
        return std::sync::Arc::new(dev_runs::FakeDriver);
    }
    #[cfg(all(feature = "gui", unix))]
    if let Some(dir) = store
        .status()
        .ok()
        .and_then(|s| s.path.parent().map(std::path::Path::to_path_buf))
    {
        return std::sync::Arc::new(connections::ChatGptDriver::new(&dir));
    }
    let _ = store;
    std::sync::Arc::new(runs::Unavailable)
}

fn app_state_with(
    mut store: Store,
    settings_env: settings::Env,
    driver: std::sync::Arc<dyn runs::RunDriver>,
) -> AppState {
    // Runs live only while the app is open: a session still `running` lost its run to a quit or a
    // crash. It is marked, never resumed; the user resumes it.
    if let Err(error) = store.interrupt_running_sessions() {
        tracing::warn!(%error, "could not mark interrupted sessions");
    }
    // The same for terminals: none outlives the app, so one still `running` was stopped by a quit.
    if let Err(error) = store.mark_running_terminals_stopped() {
        tracing::warn!(%error, "could not mark stopped terminals");
    }
    let hub = morgan_agent::events::RunHub::new();
    AppState {
        settings_env,
        runs: runs::RunManager::new(hub.clone(), driver),
        hub,
        terminal_host: terminal_host::TerminalHost::default(),
        core: Mutex::new(Core {
            store,
            opened: None,
            polls: PollSummary::new(),
        }),
    }
}

#[cfg(feature = "gui")]
pub fn run() -> anyhow::Result<()> {
    let store = Store::open_default()?;
    let path = store.status()?.path;
    let data_dir = path
        .parent()
        .ok_or_else(|| anyhow::anyhow!("Morgan data folder is unavailable"))?;
    blobs::register_protocol(register(tauri::Builder::default()))
        .manage(connections::Connections::new(data_dir))
        .manage(run_stream::channel::Subscriptions::default())
        .manage(app_state(store, settings::Env::from_process()))
        .on_window_event(|window, event| {
            // Closing the window while a run is active asks first; the UI answers with `quit_app`.
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                warn_before_quit(tauri::Manager::app_handle(window), || api.prevent_close());
            }
        })
        .setup(|app| {
            // Saves running terminals' screens every few seconds and stops removed ones (#186).
            let handle = app.handle().clone();
            terminal_host::lifecycle::spawn_tending(move || {
                tauri::Manager::state::<AppState>(&handle).tend_terminals();
            });
            Ok(())
        })
        .build(tauri::generate_context!())?
        .run(|app, event| {
            // The same for a quit that does not come from the window (Cmd+Q).
            if let tauri::RunEvent::ExitRequested {
                api, code: None, ..
            } = &event
            {
                warn_before_quit(app, || api.prevent_exit());
            }
            // No terminal outlives the app (#181): SIGHUP, a short grace, then SIGKILL to what is
            // left in each terminal's session, before the process exits.
            if let tauri::RunEvent::Exit = event {
                tauri::Manager::state::<AppState>(app).stop_terminals();
            }
        });
    Ok(())
}

/// Holds back a quit while a session runs or a terminal runs a program other than its shell, and
/// tells the UI to ask (#186). Terminals at a prompt stop without asking. An explicit `quit_app`
/// exits with a code, so it is never held back.
#[cfg(feature = "gui")]
fn warn_before_quit(app: &tauri::AppHandle, hold: impl FnOnce()) {
    use tauri::{Emitter, Manager};
    if let Some(held) = app.state::<AppState>().quit_hold() {
        hold();
        let _ = app.emit("quit-while-running", held);
    }
}

/// The quit the user confirmed: stops the runs, marks their sessions interrupted, and exits. The
/// exit stops every terminal (`RunEvent::Exit`).
#[cfg(feature = "gui")]
#[tauri::command]
async fn quit_app(app: tauri::AppHandle) -> Result<(), String> {
    // Waiting for runs to stop blocks, so it must not sit on an async worker.
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        tauri::Manager::state::<AppState>(&handle).interrupt_runs_for_quit()
    })
    .await
    .map_err(|error| error.to_string())??;
    app.exit(0);
    Ok(())
}

#[cfg(test)]
#[path = "app_tests.rs"]
mod tests;
