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

/// A scripted run for the browser bridge, so Playwright can drive the same stream with no network.
#[cfg(all(debug_assertions, feature = "dev-browser"))]
pub(crate) mod scripted {
    use std::time::Duration;

    use futures_util::future::BoxFuture;
    use morgan_agent::{
        agent::{
            AssistantItem, Prompt, Provider, ProviderError, ProviderErrorKind, ProviderEvent,
            RunControl, ToolCall, ToolDefinition, ToolExecutor, ToolOutcome,
        },
        scripted::ScriptedProvider,
        session::run_session_turn_with_control,
    };
    use morgan_core::Store;
    use serde::Deserialize;

    use crate::app::{AppState, lock};

    /// What the scripted model says, and how slowly.
    #[derive(Debug, Deserialize)]
    #[serde(default)]
    pub(crate) struct ScriptedRun {
        pub(crate) prompt: String,
        pub(crate) text: String,
        pub(crate) chunk_chars: usize,
        pub(crate) delay_ms: u64,
    }

    impl Default for ScriptedRun {
        fn default() -> Self {
            Self {
                prompt: "Hello".to_owned(),
                text: "This is a scripted reply, streamed in small pieces.".to_owned(),
                chunk_chars: 4,
                delay_ms: 30,
            }
        }
    }

    struct NoTools;
    impl ToolExecutor for NoTools {
        fn definitions(&self) -> &[ToolDefinition] {
            &[]
        }
        fn execute<'a>(&'a mut self, _: &'a ToolCall) -> BoxFuture<'a, ToolOutcome> {
            Box::pin(async { ToolOutcome::Error("No tools in a scripted run.".into()) })
        }
    }

    impl AppState {
        /// Starts a scripted run of `session_id` in the background. The run uses its own store
        /// connection, so it never holds the app's store lock while it waits for the model.
        pub(crate) fn start_scripted_run(
            &self,
            session_id: String,
            run: ScriptedRun,
        ) -> Result<(), String> {
            let path = lock(self)?
                .store
                .status()
                .map_err(|error| error.to_string())?
                .path;
            let mut store = Store::open(&path).map_err(|error| error.to_string())?;
            let hub = self.run_hub().clone();
            let chars: Vec<char> = run.text.chars().collect();
            let mut script = Vec::new();
            let mut shown = String::new();
            for piece in chars.chunks(run.chunk_chars.max(1)) {
                let piece: String = piece.iter().collect();
                shown.push_str(&piece);
                script.push(Ok(ProviderEvent::TextDelta {
                    item_id: "reply".to_owned(),
                    text: piece,
                }));
            }
            script.push(Ok(ProviderEvent::Item(AssistantItem::Text {
                item_id: "reply".to_owned(),
                text: shown,
            })));
            script.push(Ok(ProviderEvent::Completed));
            let mut provider = ScriptedProvider::new("scripted", [script])
                .paced(Duration::from_millis(run.delay_ms));
            let prompt = Prompt {
                text: run.prompt,
                attachments: Vec::new(),
            };
            tokio::spawn(async move {
                let sink = hub.sink(&session_id);
                let result = run_session_turn_with_control(
                    &mut store,
                    &session_id,
                    &mut provider,
                    &mut NoTools,
                    prompt,
                    &RunControl::new(),
                    sink,
                )
                .await;
                if let Err(error) = result {
                    tracing::warn!(%error, "scripted run failed");
                }
            });
            Ok(())
        }
    }

    /// The model behind `MORGAN_AGENT_PROVIDER=fake`: echoes the prompt, streamed slowly enough
    /// to press Stop. A prompt that starts with `fail:` ends the run in a usage-limit error, and one
    /// that starts with `slow:` streams a long reply (about ten seconds) so a test can queue and stop.
    pub(crate) struct FakeDriver;

    impl crate::app::runs::RunDriver for FakeDriver {
        fn check(&self) -> Result<(), ProviderError> {
            Ok(())
        }

        fn default_model(&self) -> BoxFuture<'_, Result<String, ProviderError>> {
            Box::pin(async { Ok("fake".to_owned()) })
        }

        fn provider(&self, prompt: &Prompt) -> Result<Box<dyn Provider + '_>, ProviderError> {
            if prompt.text.starts_with("fail:") {
                return Err(ProviderError {
                    kind: ProviderErrorKind::UsageLimit,
                    ..ProviderError::new("Your ChatGPT plan usage limit was reached.")
                });
            }
            let text = if prompt.text.starts_with("slow:") {
                "Still working on it. ".repeat(20)
            } else {
                format!("You said: {}", prompt.text)
            };
            let mut script = Vec::new();
            for piece in text.chars().collect::<Vec<_>>().chunks(4) {
                script.push(Ok(ProviderEvent::TextDelta {
                    item_id: "reply".to_owned(),
                    text: piece.iter().collect(),
                }));
            }
            script.push(Ok(ProviderEvent::Item(AssistantItem::Text {
                item_id: "reply".to_owned(),
                text,
            })));
            script.push(Ok(ProviderEvent::Completed));
            Ok(Box::new(
                ScriptedProvider::new("fake", [script]).paced(Duration::from_millis(40)),
            ))
        }
    }
}
