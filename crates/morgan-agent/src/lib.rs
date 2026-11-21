//! Rust-side agent, credential, and provider code for Morgan.

pub mod agent;
pub mod chatgpt;
pub mod credentials;
pub mod responses;
pub mod scripted;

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
    let request_id = response
        .headers()
        .get("x-request-id")
        .and_then(|value| value.to_str().ok())
        .map(str::to_owned);
    let code = response.json::<Value>().await.ok().and_then(|body| {
        body.pointer("/error/code")
            .or_else(|| body.get("error"))
            .and_then(Value::as_str)
            .map(str::to_owned)
    });
    Err(Error::Http {
        status,
        code,
        request_id,
    })
}
