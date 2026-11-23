//! Rust-side agent, credential, and provider code for Morgan.

pub mod agent;
pub mod chatgpt;
pub mod compaction;
pub mod credentials;
pub mod events;
pub mod registry_tools;
pub mod responses;
pub mod run;
pub mod scripted;
pub mod session;
pub mod tools;

use reqwest::{Client, Response, StatusCode};
use serde_json::Value;
use std::time::Duration;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum Error {
    #[error("HTTP transport error")]
    Transport(#[source] reqwest::Error),
    #[error("local I/O error")]
    Io(#[from] std::io::Error),
    #[error("OpenAI returned HTTP {status}")]
    Http {
        status: StatusCode,
        code: Option<String>,
        param: Option<String>,
        request_id: Option<String>,
    },
    #[error("ChatGPT authorization was declined")]
    AuthorizationDenied,
    #[error("{0}")]
    Protocol(&'static str),
}

fn transport(error: reqwest::Error) -> Error {
    Error::Transport(error.without_url())
}

fn client() -> Result<Client, Error> {
    Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(15))
        .read_timeout(Duration::from_secs(60))
        .build()
        .map_err(transport)
}

async fn success(response: Response) -> Result<Response, Error> {
    let status = response.status();
    if status.is_success() {
        return Ok(response);
    }
    let request_id = request_id(&response);
    let body = response.json::<Value>().await.unwrap_or_default();
    let field = |value: Option<&Value>| value.and_then(Value::as_str).map(str::to_owned);
    let code = field(body.pointer("/error/code").or_else(|| body.get("error")));
    let param = field(body.pointer("/error/param"));
    Err(Error::Http {
        status,
        code,
        param,
        request_id,
    })
}

fn request_id(response: &Response) -> Option<String> {
    response
        .headers()
        .get("x-request-id")
        .and_then(|value| value.to_str().ok())
        .map(str::to_owned)
}
