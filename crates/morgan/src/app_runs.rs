//! Starting, queueing and stopping agent runs for the app. One run per session at a time: a message
//! sent while a run is active waits in that run's queue and starts when the run completes normally.
//!
//! A run that pauses (its budget, a plan usage limit) keeps its queue: the messages wait here until
//! the next run of the session, which answers them in order after its own.
//!
//! A run uses its own store connection, so it never holds the app's store lock while it waits for
//! the model. The queue lives in memory (sessions run only while the app is open); every
//! subscriber reads it from the run hub, so a reopened workspace shows the same Queued messages.

use std::{
    collections::{HashMap, VecDeque},
    path::{Path, PathBuf},
    sync::{Arc, Mutex, MutexGuard},
    time::Duration,
};

use futures_util::future::BoxFuture;
use morgan_agent::{
    agent::{
        AgentEvent, Prompt, Provider, ProviderError, ProviderErrorKind, RunControl, RunError,
        RunState, ToolExecutor,
    },
    events::RunHub,
    registry_tools::RegistryTools,
    run::RETRY_DELAYS,
    session::{RunOptions, record_failed_prompt, run_session_turn_with_control},
    tools::NoTools,
};
use morgan_core::{Store, sessions::SessionState};
use morgan_tools::Actor;

use super::{AppState, lock};

/// Where a run gets its model from. The app uses the selected connection; tests and the dev
/// browser use a scripted model.
pub(crate) trait RunDriver: Send + Sync + 'static {
    /// Checks the connection can run a session (not signed out, plan usage on). Never waits on
    /// the network, so a message starts at once.
    fn check(&self) -> Result<(), ProviderError>;
    /// The model a session with no model yet should use. Asked only for such a session.
    fn default_model(&self) -> BoxFuture<'_, Result<String, ProviderError>>;
    /// The provider for one run, answering `prompt` (none for a retry).
    fn provider(&self, prompt: Option<&Prompt>) -> Result<Box<dyn Provider + '_>, ProviderError>;
    /// The waits before each retry of a request the model refused as retryable.
    fn retry_delays(&self) -> &'static [Duration] {
        &RETRY_DELAYS
    }
    /// The context window of `model` in tokens, if the connection says; a run compacts its
    /// transcript only when it knows the window. Asked once per run, after `provider`.
    fn context_window(&self, model: &str) -> BoxFuture<'_, Option<u64>> {
        let _ = model;
        Box::pin(async { None })
    }
    /// The tools one run may call: the shared registry's board and doc tools, run with the
    /// session as the actor. They work on their own connection to the store at `store_path`, so
    /// a run never waits on the app's lock; the app sees their writes the way it sees MCP's.
    ///
    /// `turn` is the number of messages the person has sent the session (1 for the first run),
    /// so every change of a run carries `session:<id> turn:<n>` (see `morgan_core::attribution`).
    fn tools(&self, store_path: &Path, session: &SessionTurn) -> Box<dyn ToolExecutor + Send> {
        registry_tools(store_path, session)
    }
}

/// The default tools of a run. Without a store connection the run still goes on, with no tools.
pub(crate) fn registry_tools(
    store_path: &Path,
    session: &SessionTurn,
) -> Box<dyn ToolExecutor + Send> {
    match Store::open(store_path) {
        Ok(store) => Box::new(RegistryTools::new(store, actor_for(session))),
        Err(error) => {
            tracing::warn!(%error, "could not open the store for a run's tools");
            Box::new(NoTools)
        }
    }
}

/// The session and turn one run works for.
pub(crate) struct SessionTurn {
    pub id: String,
    pub title: String,
    pub turn: i64,
}

/// The actor edits made by a session carry: its own title, so the app labels them, and its
/// session and turn, so each change is attributed to them.
fn actor_for(session: &SessionTurn) -> Actor {
    let title = session.title.trim();
    Actor::session_turn(
        if title.is_empty() { "Agent" } else { title },
        &session.id,
        session.turn,
    )
}

/// The driver when no connection is available.
pub(crate) struct Unavailable;

fn unavailable() -> ProviderError {
    ProviderError {
        kind: ProviderErrorKind::SignedOut,
        ..ProviderError::new("No model connection is available. Connect one in Settings.")
    }
}

impl RunDriver for Unavailable {
    fn check(&self) -> Result<(), ProviderError> {
        Err(unavailable())
    }
    fn default_model(&self) -> BoxFuture<'_, Result<String, ProviderError>> {
        Box::pin(async { Err(unavailable()) })
    }
    fn provider(&self, _: Option<&Prompt>) -> Result<Box<dyn Provider + '_>, ProviderError> {
        Err(unavailable())
    }
}

pub(crate) struct RunManager {
    hub: Arc<RunHub>,
    driver: Arc<dyn RunDriver>,
    /// The sessions with a run in flight, and how to stop it.
    active: Mutex<HashMap<String, RunControl>>,
    /// Follow-ups of paused sessions, oldest first. Only touched under the `active` lock.
    paused: Mutex<HashMap<String, VecDeque<Prompt>>>,
    runtime: Option<tokio::runtime::Runtime>,
}

impl RunManager {
    pub(crate) fn new(hub: Arc<RunHub>, driver: Arc<dyn RunDriver>) -> Arc<Self> {
        let runtime = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .thread_name("morgan-runs")
            .enable_all()
            .build()
            .expect("run runtime");
        Arc::new(Self {
            hub,
            driver,
            active: Mutex::default(),
            paused: Mutex::default(),
            runtime: Some(runtime),
        })
    }

    fn active(&self) -> MutexGuard<'_, HashMap<String, RunControl>> {
        self.active
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn paused(&self) -> MutexGuard<'_, HashMap<String, VecDeque<Prompt>>> {
        self.paused
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// The first prompt of a new run and its control, taking up what a pause left queued: the
    /// held messages go first (they were sent first), then `prompt`. A retry (no prompt) continues
    /// the transcript and the held messages follow it.
    fn resume(&self, session_id: &str, prompt: Option<Prompt>) -> (Option<Prompt>, RunControl) {
        let control = RunControl::new();
        let mut held = self.paused().remove(session_id).unwrap_or_default();
        let first = match prompt {
            Some(prompt) if !held.is_empty() => {
                self.hub.publish(session_id, AgentEvent::FollowUpStarted);
                self.hub.publish(
                    session_id,
                    AgentEvent::FollowUpQueued {
                        prompt: prompt.clone(),
                    },
                );
                held.push_back(prompt);
                held.pop_front()
            }
            prompt => prompt,
        };
        for prompt in held {
            control.enqueue(prompt);
        }
        (first, control)
    }

    /// Starts a run of `session_id`, or queues `prompt` behind the run in flight. With no prompt
    /// the run continues the stored transcript (a retry); there is nothing to queue then, so a
    /// retry during a run is refused.
    pub(crate) fn send(
        self: &Arc<Self>,
        store_path: PathBuf,
        session_id: &str,
        prompt: Option<Prompt>,
    ) -> Result<(), String> {
        let mut active = self.active();
        if let Some(control) = active.get(session_id) {
            let Some(prompt) = prompt else {
                return Err("The session is already running.".to_owned());
            };
            // Queue and announce under the lock, so the run cannot start this prompt first.
            control.enqueue(prompt.clone());
            self.hub
                .publish(session_id, AgentEvent::FollowUpQueued { prompt });
            return Ok(());
        }
        let (prompt, control) = self.resume(session_id, prompt);
        active.insert(session_id.to_owned(), control.clone());
        drop(active);
        let manager = Arc::clone(self);
        let session_id = session_id.to_owned();
        self.runtime
            .as_ref()
            .expect("run runtime")
            .spawn(async move { manager.drive(store_path, session_id, prompt, control).await });
        Ok(())
    }

    /// Stops the run in flight and cancels what is queued behind it. Nothing happens when idle.
    pub(crate) fn stop(&self, session_id: &str) {
        if let Some(control) = self.active().get(session_id) {
            control.stop();
        }
    }

    /// The sessions with a run in flight.
    pub(crate) fn running(&self) -> Vec<String> {
        self.active().keys().cloned().collect()
    }

    /// Stops every run and waits (up to `wait`) for each to close its open tool calls, then marks
    /// the sessions that were running as `interrupted`. Nothing resumes them by itself.
    #[cfg_attr(not(feature = "gui"), allow(dead_code))]
    pub(crate) fn interrupt_all(
        &self,
        store: &mut Store,
        wait: std::time::Duration,
    ) -> Vec<String> {
        let ids = self.running();
        for id in &ids {
            self.stop(id);
        }
        let deadline = std::time::Instant::now() + wait;
        while !self.active().is_empty() && std::time::Instant::now() < deadline {
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        for id in &ids {
            if let Ok(mut session) = store.session(id) {
                session.state = SessionState::Interrupted;
                let _ = store.update_session(&session);
            }
        }
        ids
    }

    async fn drive(
        self: Arc<Self>,
        store_path: PathBuf,
        session_id: String,
        first: Option<Prompt>,
        control: RunControl,
    ) {
        let mut next = Some(first);
        let mut store = Store::open(&store_path);
        while let Some(prompt) = next.take() {
            let (succeeded, ended) = match store.as_mut() {
                Ok(store) => self.run_once(store, &session_id, prompt, &control).await,
                Err(error) => {
                    tracing::warn!(%error, "could not open the store for a run");
                    (false, None)
                }
            };
            // The run's final state goes out under the lock, once it is settled what runs next: a
            // client that sees `failed` or `completed` can retry or send at once and is never told
            // the session is still running.
            let mut active = self.active();
            let paused = matches!(ended, Some(AgentEvent::State(RunState::Paused)));
            if let Some(ended) = ended {
                self.hub.publish(&session_id, ended);
            }
            if succeeded {
                next = control.next_follow_up().map(Some);
            } else if paused {
                // Held for the next run, which `resume` starts with them.
                let held: VecDeque<Prompt> =
                    std::iter::from_fn(|| control.next_follow_up()).collect();
                if !held.is_empty() {
                    self.paused().insert(session_id.clone(), held);
                }
            } else {
                control.cancel_queued(&mut self.hub.sink(&session_id));
            }
            if next.is_some() {
                self.hub.publish(&session_id, AgentEvent::FollowUpStarted);
            } else {
                active.remove(&session_id);
            }
        }
    }

    /// One turn. A run that cannot get a provider ends as `failed` with the reason on the stream;
    /// its message is kept in the transcript, so a retry after reconnecting answers it. Every event
    /// is published as it comes except the final state, which is returned for `drive` to publish.
    async fn run_once(
        &self,
        store: &mut Store,
        session_id: &str,
        prompt: Option<Prompt>,
        control: &RunControl,
    ) -> (bool, Option<AgentEvent>) {
        let mut publish = self.hub.sink(session_id);
        let mut ended = None;
        let mut sink = |event: AgentEvent| match event {
            AgentEvent::State(state) if state != RunState::Running => ended = Some(event),
            event => publish(event),
        };
        let succeeded = match self.prepare(store, session_id, prompt.as_ref()).await {
            Ok((mut provider, context_window)) => {
                let mut tools: Box<dyn ToolExecutor + Send> =
                    match (store.status(), store.session(session_id)) {
                        (Ok(status), Ok(session)) => {
                            let turn = turn_number(store, session_id);
                            self.driver.tools(
                                &status.path,
                                &SessionTurn {
                                    id: session_id.to_owned(),
                                    title: session.title,
                                    turn,
                                },
                            )
                        }
                        _ => Box::new(NoTools),
                    };
                run_session_turn_with_control(
                    store,
                    session_id,
                    provider.as_mut(),
                    tools.as_mut(),
                    prompt,
                    RunOptions {
                        control: control.clone(),
                        retry_delays: self.driver.retry_delays().to_vec(),
                        context_window,
                    },
                    &mut sink,
                )
                .await
                .inspect_err(|error| tracing::debug!(%error, "run ended"))
                .is_ok()
            }
            Err(error) => {
                let error = RunError::Provider(error);
                match prompt {
                    Some(prompt) => {
                        let _ = record_failed_prompt(store, session_id, prompt, error, &mut sink);
                    }
                    None => fail(store, session_id, error, &mut sink),
                }
                false
            }
        };
        (succeeded, ended)
    }
}

impl RunManager {
    async fn prepare(
        &self,
        store: &mut Store,
        session_id: &str,
        prompt: Option<&Prompt>,
    ) -> Result<(Box<dyn Provider + '_>, Option<u64>), ProviderError> {
        self.driver.check()?;
        let storage = |error: morgan_core::Error| ProviderError::new(error.to_string());
        let mut session = store.session(session_id).map_err(storage)?;
        // A new session names no model; it takes the one the connection offers first.
        if session.agent_settings["model"] == "default" {
            session.agent_settings["model"] = self.driver.default_model().await?.into();
            store.update_session(&session).map_err(storage)?;
        }
        let provider = self.driver.provider(prompt)?;
        let model = session.agent_settings["model"].as_str().unwrap_or_default();
        Ok((provider, self.driver.context_window(model).await))
    }
}

/// How many messages the person has sent the session, counting the one this run answers. A retry
/// answers the last message again, so it is the same turn.
fn turn_number(store: &Store, session_id: &str) -> i64 {
    store
        .session_items(session_id)
        .map(|items| items.iter().filter(|item| item.kind == "user").count() as i64)
        .unwrap_or(0)
        .max(1)
}

fn fail(store: &mut Store, session_id: &str, error: RunError, emit: &mut impl FnMut(AgentEvent)) {
    if let Ok(mut session) = store.session(session_id) {
        session.state = SessionState::Failed;
        let _ = store.update_session(&session);
    }
    emit(AgentEvent::Error(error));
    emit(AgentEvent::State(RunState::Failed));
}

impl Drop for RunManager {
    fn drop(&mut self) {
        if let Some(runtime) = self.runtime.take() {
            runtime.shutdown_background();
        }
    }
}

impl AppState {
    /// Sends `text` to the session: starts a run, or queues it behind the one in flight.
    pub(crate) fn send_session_message(
        &self,
        session_id: String,
        text: String,
    ) -> Result<(), String> {
        let text = text.trim();
        if text.is_empty() {
            return Err("Write a message first.".to_owned());
        }
        let path = {
            let core = lock(self)?;
            core.store
                .session(&session_id)
                .map_err(|error| error.to_string())?;
            core.store.status().map_err(|error| error.to_string())?.path
        };
        self.runs.send(
            path,
            &session_id,
            Some(Prompt {
                text: text.to_owned(),
                attachments: Vec::new(),
            }),
        )
    }

    /// Runs the session again on its stored transcript, with no new message: the way back from a
    /// failed request (offline, signed out, a dropped stream) once the cause is fixed.
    pub(crate) fn retry_session(&self, session_id: String) -> Result<(), String> {
        let path = {
            let core = lock(self)?;
            core.store
                .session(&session_id)
                .map_err(|error| error.to_string())?;
            core.store.status().map_err(|error| error.to_string())?.path
        };
        self.runs.send(path, &session_id, None)
    }

    /// How many sessions have a run in flight, for the quit warning.
    pub(crate) fn running_session_count(&self) -> Result<usize, String> {
        Ok(self.runs.running().len())
    }

    /// The quit the user confirmed: stops the runs and marks their sessions interrupted.
    #[cfg_attr(not(feature = "gui"), allow(dead_code))]
    pub(crate) fn interrupt_runs_for_quit(&self) -> Result<usize, String> {
        let path = lock(self)?
            .store
            .status()
            .map_err(|error| error.to_string())?
            .path;
        let mut store = Store::open(&path).map_err(|error| error.to_string())?;
        Ok(self
            .runs
            .interrupt_all(&mut store, std::time::Duration::from_secs(3))
            .len())
    }

    /// Stops the session's run and cancels its queued messages.
    pub(crate) fn stop_session(&self, session_id: String) -> Result<(), String> {
        self.runs.stop(&session_id);
        Ok(())
    }
}

#[cfg(test)]
#[path = "app_runs_tests.rs"]
mod tests;
