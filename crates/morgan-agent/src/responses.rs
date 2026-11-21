//! Stateless HTTP streaming for the OpenAI Responses wire protocol.

use crate::{Error, client, request_id, success, transport};

mod provider;
use eventsource_stream::Eventsource;
use futures_util::{Stream, StreamExt};
pub use provider::{CHATGPT_USAGE_URL, OpenAiResponses};
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::pin::Pin;

const API: &str = "https://api.openai.com/v1";

pub struct Responses {
    http: Client,
    base_url: String,
}

#[derive(Deserialize)]
struct Catalog {
    models: Vec<Model>,
}

#[derive(Deserialize)]
pub struct Model {
    pub slug: String,
    pub display_name: String,
    pub visibility: String,
    #[serde(flatten)]
    pub capabilities: serde_json::Map<String, Value>,
}

/// Input and tools are Responses wire items. Keep provider-neutral transcript types upstream.
#[derive(Clone, Copy, Serialize)]
pub struct Request<'a> {
    pub model: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub instructions: Option<&'a str>,
    pub input: &'a [Value],
    #[serde(skip_serializing_if = "slice_is_empty")]
    pub tools: &'a [Value],
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tool_choice: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reasoning: Option<Reasoning<'a>>,
    #[serde(skip_serializing_if = "slice_is_empty")]
    pub include: &'a [&'a str],
}

fn slice_is_empty<T>(slice: &&[T]) -> bool {
    slice.is_empty()
}

#[derive(Clone, Copy, Serialize)]
pub struct Reasoning<'a> {
    pub effort: &'a str,
}

#[derive(Serialize)]
struct StreamingRequest<'a> {
    #[serde(flatten)]
    request: Request<'a>,
    store: bool,
    stream: bool,
}

impl Responses {
    pub fn new() -> Result<Self, Error> {
        Ok(Self {
            http: client()?,
            base_url: API.into(),
        })
    }

    pub async fn list_models(&self, access_token: &str) -> Result<Vec<Model>, Error> {
        let response = self
            .http
            .get(format!("{}/models", self.base_url))
            .bearer_auth(access_token)
            .send()
            .await
            .map_err(transport)?;
        let catalog = success(response)
            .await?
            .json::<Catalog>()
            .await
            .map_err(transport)?;
        Ok(catalog.models)
    }

    pub async fn stream(
        &self,
        access_token: &str,
        request: Request<'_>,
    ) -> Result<ResponseStream, Error> {
        let response = self
            .http
            .post(format!("{}/responses", self.base_url))
            .bearer_auth(access_token)
            .json(&StreamingRequest {
                request,
                store: false,
                stream: true,
            })
            .send()
            .await
            .map_err(transport)?;
        let response = success(response).await?;
        let id = request_id(&response);
        let mut stream = ResponseStream::from_bytes(response.bytes_stream());
        stream.request_id = id;
        Ok(stream)
    }
}

#[derive(Deserialize)]
pub struct Event {
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(flatten)]
    pub fields: serde_json::Map<String, Value>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Terminal {
    Completed,
    Failed,
    Incomplete,
    Error,
}

impl Event {
    pub fn terminal(&self) -> Option<Terminal> {
        match self.kind.as_str() {
            "response.completed" => Some(Terminal::Completed),
            "response.failed" => Some(Terminal::Failed),
            "response.incomplete" => Some(Terminal::Incomplete),
            "error" => Some(Terminal::Error),
            _ => None,
        }
    }
}

pub struct ResponseStream {
    request_id: Option<String>,
    events: Pin<Box<dyn Stream<Item = Result<Event, Error>> + Send>>,
    done: bool,
}

impl ResponseStream {
    /// Decode SSE from arbitrary byte chunks. Useful for replaying captured fixtures.
    pub fn from_bytes<B, E>(bytes: impl Stream<Item = Result<B, E>> + Send + 'static) -> Self
    where
        B: AsRef<[u8]> + Send + 'static,
        E: Send + 'static,
    {
        let events = bytes.eventsource().map(|event| {
            let event = event.map_err(|_| Error::Protocol("Could not read Responses SSE"))?;
            serde_json::from_str::<Event>(&event.data)
                .map_err(|_| Error::Protocol("Invalid Responses SSE event data"))
        });
        Self {
            request_id: None,
            events: Box::pin(events),
            done: false,
        }
    }

    /// Return each event through the terminal event, or report an interrupted stream.
    pub async fn next_event(&mut self) -> Result<Option<Event>, Error> {
        if self.done {
            return Ok(None);
        }
        match self.events.next().await {
            Some(Ok(event)) => {
                self.done = event.terminal().is_some();
                Ok(Some(event))
            }
            result => {
                self.done = true;
                Err(result.and_then(Result::err).unwrap_or(Error::Protocol(
                    "Responses SSE ended before a terminal event",
                )))
            }
        }
    }
}

#[cfg(test)]
#[path = "responses_tests.rs"]
mod tests;
