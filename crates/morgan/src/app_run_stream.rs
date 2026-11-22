//! Session run events for the UI: join a session (snapshot, then live events). The Tauri command
//! sends them over a channel; the dev browser bridge sends the same events as server-sent events.

#[cfg(all(debug_assertions, feature = "dev-browser"))]
use std::sync::Arc;

#[cfg(all(debug_assertions, feature = "dev-browser"))]
use morgan_agent::events::RunHub;
use morgan_agent::events::Subscription;

use super::{AppState, lock};

impl AppState {
    #[cfg(all(debug_assertions, feature = "dev-browser"))]
    pub(crate) fn run_hub(&self) -> &Arc<RunHub> {
        &self.hub
    }

    /// Registers for the session's live events, then reads its stored transcript. The first event
    /// the subscription yields is the snapshot; see `RunHub::join`.
    pub(crate) fn join_session(&self, session_id: &str) -> Result<Subscription, String> {
        let core = lock(self)?;
        self.hub
            .join(&core.store, session_id)
            .map_err(|error| error.to_string())
    }
}

/// `subscribe_session` and `unsubscribe_session`: the desktop WebView's end of the stream.
#[cfg(feature = "gui")]
pub(crate) mod channel {
    use std::{collections::HashMap, sync::Mutex};

    use morgan_agent::events::SessionEvent;
    use tauri::{State, ipc::Channel};
    use tokio::sync::oneshot;

    use crate::app::AppState;

    /// The live subscriptions, by the id the UI chose, so the UI can end one.
    #[derive(Default)]
    pub(crate) struct Subscriptions(Mutex<HashMap<String, oneshot::Sender<()>>>);

    /// Sends the snapshot, then every live event in order, until the WebView stops listening or
    /// calls `unsubscribe_session`. The call stays pending for as long as the subscription lives. It
    /// never holds the store lock while waiting.
    #[tauri::command]
    pub(crate) async fn subscribe_session(
        state: State<'_, AppState>,
        subscriptions: State<'_, Subscriptions>,
        session_id: String,
        subscription_id: String,
        on_event: Channel<SessionEvent>,
    ) -> Result<(), String> {
        let mut subscription = state.join_session(&session_id)?;
        let (cancel, mut cancelled) = oneshot::channel();
        subscriptions
            .0
            .lock()
            .map_err(|_| "subscriptions lock poisoned".to_owned())?
            .insert(subscription_id.clone(), cancel);
        let result = async {
            on_event
                .send(subscription.snapshot.clone())
                .map_err(|error| error.to_string())?;
            loop {
                tokio::select! {
                    _ = &mut cancelled => return Ok(()),
                    event = subscription.recv() => {
                        let Some(event) = event else { return Ok(()) };
                        if on_event.send(event).is_err() {
                            return Ok(());
                        }
                    }
                }
            }
        }
        .await;
        if let Ok(mut live) = subscriptions.0.lock() {
            live.remove(&subscription_id);
        }
        result
    }

    /// Ends a subscription; unknown ids are ignored, since it may have ended already.
    #[tauri::command]
    pub(crate) fn unsubscribe_session(
        subscriptions: State<'_, Subscriptions>,
        subscription_id: String,
    ) -> Result<(), String> {
        let cancel = subscriptions
            .0
            .lock()
            .map_err(|_| "subscriptions lock poisoned".to_owned())?
            .remove(&subscription_id);
        if let Some(cancel) = cancel {
            let _ = cancel.send(());
        }
        Ok(())
    }
}
