//! In-memory provider for exercising agent turns without network access.

use crate::agent::{Item, Provider, ProviderError, ProviderEvent, ProviderRequest, ProviderStream};
use futures_util::{StreamExt, future::BoxFuture, stream};
use std::{collections::VecDeque, time::Duration};

pub struct ScriptedProvider {
    connection_id: String,
    scripts: VecDeque<Vec<Result<ProviderEvent, ProviderError>>>,
    requests: Vec<Vec<Item>>,
    hang: bool,
    delay: Option<Duration>,
}

impl ScriptedProvider {
    pub fn new(
        connection_id: impl Into<String>,
        scripts: impl IntoIterator<Item = Vec<Result<ProviderEvent, ProviderError>>>,
    ) -> Self {
        Self {
            connection_id: connection_id.into(),
            scripts: scripts.into_iter().collect(),
            requests: Vec::new(),
            hang: false,
            delay: None,
        }
    }

    /// Waits `delay` before each event, as a slow model would stream.
    pub fn paced(mut self, delay: Duration) -> Self {
        self.delay = Some(delay);
        self
    }

    /// Keeps every response stream open after its events, as a stalled connection would.
    pub fn hanging(mut self) -> Self {
        self.hang = true;
        self
    }

    pub fn requests(&self) -> &[Vec<Item>] {
        &self.requests
    }
}

impl Provider for ScriptedProvider {
    fn connection_id(&self) -> &str {
        &self.connection_id
    }

    fn stream<'a>(
        &'a mut self,
        request: ProviderRequest<'a>,
    ) -> BoxFuture<'a, Result<ProviderStream, ProviderError>> {
        let script = self.scripts.pop_front();
        let hang = self.hang;
        let delay = self.delay;
        self.requests
            .push(request.history.iter().map(|item| (*item).clone()).collect());
        Box::pin(async move {
            let script = script.ok_or_else(|| {
                ProviderError::new("scripted provider has no response for this request")
            })?;
            let events = stream::iter(script).then(move |event| async move {
                if let Some(delay) = delay {
                    tokio::time::sleep(delay).await;
                }
                event
            });
            Ok(if hang {
                events.chain(stream::pending()).boxed()
            } else {
                events.boxed()
            })
        })
    }
}
