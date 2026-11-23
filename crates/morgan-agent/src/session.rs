//! Durable agent sessions, using the same store as the app and MCP server.

use std::time::Duration;

use morgan_core::{
    Store,
    sessions::{Session, SessionState},
};

use crate::{
    agent::{
        AgentEvent, Item, Prompt, Provider, RunControl, RunError, RunState, SessionUsage, Settings,
        ToolExecutor,
    },
    run::{RETRY_DELAYS, Run, unanswered_results},
};

/// How a session run is driven beyond its transcript and settings. `&RunControl` converts into
/// the defaults with that control.
#[derive(Clone)]
pub struct RunOptions {
    /// Stops the run and holds follow-ups for it.
    pub control: RunControl,
    /// The waits before each retry of a refused request; see [`Run::retry_delays`].
    pub retry_delays: Vec<Duration>,
    /// The model's context window, if known; the run compacts only with one. See
    /// [`Run::context_window`].
    pub context_window: Option<u64>,
}

impl Default for RunOptions {
    fn default() -> Self {
        Self {
            control: RunControl::new(),
            retry_delays: RETRY_DELAYS.to_vec(),
            context_window: None,
        }
    }
}

impl From<&RunControl> for RunOptions {
    fn from(control: &RunControl) -> Self {
        Self {
            control: control.clone(),
            ..Self::default()
        }
    }
}

/// Maps a store failure to [`RunError::Storage`], logging what failed. Store errors name ids and
/// SQL failures only, never transcript text.
pub(crate) fn storage(context: &'static str) -> impl FnOnce(morgan_core::Error) -> RunError {
    move |error| {
        tracing::warn!(%error, context, "session storage failed");
        RunError::Storage
    }
}

/// Maps a (de)serialization failure to [`RunError::Storage`]. Only the error's category and
/// position are logged: a serde message can quote the payload.
fn codec(context: &'static str) -> impl FnOnce(serde_json::Error) -> RunError {
    move |error| {
        tracing::warn!(
            category = ?error.classify(),
            line = error.line(),
            column = error.column(),
            context,
            "session data could not be read or written"
        );
        RunError::Storage
    }
}

/// Creates a session whose settings can be used by the agent loop after restart.
pub fn create_session(
    store: &mut Store,
    title: &str,
    settings: &Settings,
) -> Result<Session, RunError> {
    let settings = serde_json::to_value(settings).map_err(codec("encode settings"))?;
    store
        .create_session(title, settings)
        .map_err(storage("create session"))
}

/// Reloads complete items, including opaque provider continuation data, in sequence order.
pub fn load_transcript(store: &Store, id: &str) -> Result<Vec<Item>, RunError> {
    store
        .session_items(id)
        .map_err(storage("read transcript"))?
        .into_iter()
        .enumerate()
        .map(|(index, row)| {
            if row.seq != index as i64 {
                tracing::warn!(seq = row.seq, index, "transcript has a gap");
                return Err(RunError::Storage);
            }
            let item: Item = serde_json::from_value(row.payload).map_err(codec("decode item"))?;
            if row.kind != item.kind() {
                tracing::warn!(seq = row.seq, kind = %row.kind, "item kind disagrees with its row");
                return Err(RunError::Storage);
            }
            Ok(item)
        })
        .collect()
}

/// The session's token totals, zero before its first request.
pub fn load_usage(store: &Store, id: &str) -> Result<SessionUsage, RunError> {
    match store.session_usage(id).map_err(storage("read usage"))? {
        Some(usage) => serde_json::from_value(usage).map_err(codec("decode usage")),
        None => Ok(SessionUsage::default()),
    }
}

fn save_usage(store: &mut Store, id: &str, usage: &SessionUsage) -> Result<(), RunError> {
    let usage = serde_json::to_value(usage).map_err(codec("encode usage"))?;
    store
        .set_session_usage(id, &usage)
        .map_err(storage("save usage"))
}

/// Appends one complete item at `index`. Fails if another writer got there first.
pub fn append_item(store: &mut Store, id: &str, index: usize, item: &Item) -> Result<(), RunError> {
    let payload = serde_json::to_value(item).map_err(codec("encode item"))?;
    store
        .append_session_item(id, index as i64, item.kind(), &payload)
        .map_err(storage("append item"))
}

/// Runs a turn against the persisted transcript. Streaming deltas are never stored.
#[expect(
    clippy::too_many_arguments,
    reason = "legacy: over the complexity limit; shrink it, never grow it"
)]
pub async fn run_session_turn(
    store: &mut Store,
    id: &str,
    provider: &mut dyn Provider,
    tools: &mut dyn ToolExecutor,
    prompt: impl Into<Option<Prompt>>,
    emit: impl FnMut(AgentEvent),
) -> Result<(), RunError> {
    run_session_turn_with_control(
        store,
        id,
        provider,
        tools,
        prompt,
        RunOptions::default(),
        emit,
    )
    .await
}

/// Like [`run_session_turn`], driven by `options`: it can be stopped through their control. With
/// no prompt, the run continues the stored transcript (a retry after a failed request).
#[expect(
    clippy::too_many_arguments,
    reason = "legacy: over the complexity limit; shrink it, never grow it"
)]
pub async fn run_session_turn_with_control(
    store: &mut Store,
    id: &str,
    provider: &mut dyn Provider,
    tools: &mut dyn ToolExecutor,
    prompt: impl Into<Option<Prompt>>,
    options: impl Into<RunOptions>,
    mut emit: impl FnMut(AgentEvent),
) -> Result<(), RunError> {
    let options = options.into();
    let mut session = store.session(id).map_err(storage("read session"))?;
    if session.archived_at.is_some() {
        tracing::warn!("refused a run of an archived session");
        return Err(RunError::Storage);
    }
    let settings: Settings =
        serde_json::from_value(session.agent_settings.clone()).map_err(codec("decode settings"))?;
    let mut history = load_transcript(store, id)?;
    let mut usage = load_usage(store, id)?;
    session.state = SessionState::Running;
    store
        .update_session(&session)
        .map_err(storage("mark session running"))?;

    let result = {
        let store = &mut *store;
        Run::new(provider, tools, &settings)
            .control(&options.control)
            .retry_delays(&options.retry_delays)
            .context_window(options.context_window)
            .persist(move |index, item| append_item(store, id, index, item))
            .turn(&mut history, prompt.into(), |event| match event {
                // Publish the final state only after it has reached the store.
                AgentEvent::State(state) if state != RunState::Running => {}
                AgentEvent::Usage(request) => {
                    usage.add(&request);
                    emit(event);
                    emit(AgentEvent::SessionUsage(usage));
                }
                event => emit(event),
            })
            .await
    };

    let (session_state, run_state) = match &result {
        Ok(()) => (SessionState::Completed, RunState::Completed),
        Err(RunError::Stopped) => (SessionState::Stopped, RunState::Stopped),
        Err(error) if error.pauses() => (SessionState::Paused, RunState::Paused),
        Err(_) => (SessionState::Failed, RunState::Failed),
    };
    session.state = session_state;
    // The totals are kept once per run; a run that dies with the app loses only its own.
    let saved = save_usage(store, id, &usage);
    let finished = saved.and_then(|()| {
        store
            .update_session(&session)
            .map_err(storage("mark session finished"))
    });
    if finished.is_err() {
        emit(AgentEvent::Error(RunError::Storage));
        emit(AgentEvent::State(RunState::Failed));
        return Err(RunError::Storage);
    }
    emit(AgentEvent::State(run_state));
    result
}

/// Records a prompt that never reached a run (no connection, no model) and ends the session as
/// failed (or paused, for a usage limit) with `error` on the stream, so the message stays in the transcript for a retry.
pub fn record_failed_prompt(
    store: &mut Store,
    id: &str,
    prompt: Prompt,
    error: RunError,
    mut emit: impl FnMut(AgentEvent),
) -> Result<(), RunError> {
    emit(AgentEvent::State(RunState::Running));
    // Close calls a crash left open first, so the prompt never sits between a call and its result.
    let history = load_transcript(store, id)?;
    let items = unanswered_results(&history)
        .into_iter()
        .chain([Item::User(prompt)]);
    let mut recorded = Ok(());
    for (index, item) in (history.len()..).zip(items) {
        recorded = append_item(store, id, index, &item);
        if recorded.is_err() {
            break;
        }
        emit(AgentEvent::ItemCompleted { index, item });
    }
    let mut session = store.session(id).map_err(storage("read session"))?;
    let (session_state, run_state) = if error.pauses() {
        (SessionState::Paused, RunState::Paused)
    } else {
        (SessionState::Failed, RunState::Failed)
    };
    session.state = session_state;
    store
        .update_session(&session)
        .map_err(storage("mark session failed"))?;
    emit(AgentEvent::Error(error));
    emit(AgentEvent::State(run_state));
    recorded
}
