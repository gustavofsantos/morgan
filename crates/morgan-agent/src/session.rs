//! Durable agent sessions, using the same store as the app and MCP server.

use morgan_core::{
    Store,
    sessions::{Session, SessionState},
};

use crate::agent::{
    AgentEvent, AssistantItem, Item, Prompt, Provider, RunControl, RunError, RunState, Settings,
    ToolExecutor, run_turn_with_persistence,
};

/// Creates a session whose settings can be used by the agent loop after restart.
pub fn create_session(
    store: &mut Store,
    title: &str,
    settings: &Settings,
) -> Result<Session, RunError> {
    let settings = serde_json::to_value(settings).map_err(|_| RunError::Storage)?;
    store
        .create_session(title, settings)
        .map_err(|_| RunError::Storage)
}

/// Reloads complete items, including opaque provider continuation data, in sequence order.
pub fn load_transcript(store: &Store, id: &str) -> Result<Vec<Item>, RunError> {
    store
        .session_items(id)
        .map_err(|_| RunError::Storage)?
        .into_iter()
        .enumerate()
        .map(|(index, row)| {
            if row.seq != index as i64 {
                return Err(RunError::Storage);
            }
            let item: Item = serde_json::from_value(row.payload).map_err(|_| RunError::Storage)?;
            if row.kind != item_kind(&item) {
                return Err(RunError::Storage);
            }
            Ok(item)
        })
        .collect()
}

/// Runs a turn against the persisted transcript. Streaming deltas are never stored.
pub async fn run_session_turn(
    store: &mut Store,
    id: &str,
    provider: &mut dyn Provider,
    tools: &mut dyn ToolExecutor,
    prompt: Prompt,
    emit: impl FnMut(AgentEvent),
) -> Result<(), RunError> {
    run_session_turn_with_control(store, id, provider, tools, prompt, &RunControl::new(), emit)
        .await
}

/// Like [`run_session_turn`], but the run can be stopped through `control`.
pub async fn run_session_turn_with_control(
    store: &mut Store,
    id: &str,
    provider: &mut dyn Provider,
    tools: &mut dyn ToolExecutor,
    prompt: Prompt,
    control: &RunControl,
    mut emit: impl FnMut(AgentEvent),
) -> Result<(), RunError> {
    let mut session = store.session(id).map_err(|_| RunError::Storage)?;
    if session.archived_at.is_some() {
        return Err(RunError::Storage);
    }
    let settings: Settings =
        serde_json::from_value(session.agent_settings.clone()).map_err(|_| RunError::Storage)?;
    let mut history = load_transcript(store, id)?;
    session.state = SessionState::Running;
    store
        .update_session(&session)
        .map_err(|_| RunError::Storage)?;

    let result = run_turn_with_persistence(
        provider,
        tools,
        &settings,
        &mut history,
        prompt,
        (control, |event| {
            // Publish the final state only after it has reached the store.
            if !matches!(
                event,
                AgentEvent::State(RunState::Completed | RunState::Failed | RunState::Stopped)
            ) {
                emit(event);
            }
        }),
        |index, item| {
            let payload = serde_json::to_value(item).map_err(|_| RunError::Storage)?;
            store
                .append_session_item(id, index as i64, item_kind(item), &payload)
                .map_err(|_| RunError::Storage)
        },
    )
    .await;

    let (session_state, run_state) = match &result {
        Ok(()) => (SessionState::Completed, RunState::Completed),
        Err(RunError::Stopped) => (SessionState::Stopped, RunState::Stopped),
        Err(_) => (SessionState::Failed, RunState::Failed),
    };
    session.state = session_state;
    if store.update_session(&session).is_err() {
        emit(AgentEvent::Error(RunError::Storage));
        emit(AgentEvent::State(RunState::Failed));
        return Err(RunError::Storage);
    }
    emit(AgentEvent::State(run_state));
    result
}

fn item_kind(item: &Item) -> &'static str {
    match item {
        Item::User(_) => "user",
        Item::Assistant(AssistantItem::Text { .. }) => "assistant_text",
        Item::Assistant(AssistantItem::Reasoning(_)) => "reasoning",
        Item::Assistant(AssistantItem::ToolCall(_)) => "tool_call",
        Item::ToolResult { .. } => "tool_result",
        Item::Notice(_) => "notice",
    }
}
