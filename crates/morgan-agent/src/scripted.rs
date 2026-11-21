//! In-memory provider for exercising agent turns without network access.

use crate::agent::{Item, Provider, ProviderError, ProviderEvent, ProviderRequest, ProviderStream};
use futures_util::{StreamExt, future::BoxFuture, stream};
use std::collections::VecDeque;

pub struct ScriptedProvider {
    connection_id: String,
    scripts: VecDeque<Vec<Result<ProviderEvent, ProviderError>>>,
    requests: Vec<Vec<Item>>,
    hang: bool,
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
        }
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
        self.requests
            .push(request.history.iter().map(|item| (*item).clone()).collect());
        Box::pin(async move {
            let script = script.ok_or_else(|| {
                ProviderError::new("scripted provider has no response for this request")
            })?;
            let events = stream::iter(script);
            Ok(if hang {
                events.chain(stream::pending()).boxed()
            } else {
                events.boxed()
            })
        })
    }
}
