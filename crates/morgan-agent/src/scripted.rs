//! In-memory provider for exercising agent turns without network access.

use crate::agent::{Item, Provider, ProviderError, ProviderEvent, ProviderRequest, ProviderStream};
use futures_util::{StreamExt, future::BoxFuture, stream};
use std::collections::VecDeque;

pub struct ScriptedProvider {
    connection_id: String,
    scripts: VecDeque<Vec<Result<ProviderEvent, ProviderError>>>,
    requests: Vec<Vec<Item>>,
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
        }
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
        self.requests
            .push(request.history.iter().map(|item| (*item).clone()).collect());
        Box::pin(async move {
            let script = script.ok_or_else(|| ProviderError {
                message: "scripted provider has no response for this request".into(),
            })?;
            Ok(stream::iter(script).boxed())
        })
    }
}
