//! One MCP tool call over the daemon's socket. `morgan send` and the other commands are MCP clients
//! named after `--from`: the same tools, the same rules and the same author an agent has.

use morgan_client::{ClientError, Daemon};
use morgan_protocol::ClientKind;
use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt};

/// The MCP version the commands speak.
const MCP_VERSION: &str = "2025-06-18";

/// Why a call did not answer with a result.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Failure {
    /// `not_found`, `invalid`, `unavailable`, … as the daemon's error codes.
    pub code: String,
    pub message: String,
}

impl Failure {
    pub fn new(code: &str, message: impl Into<String>) -> Self {
        Self {
            code: code.to_owned(),
            message: message.into(),
        }
    }

    fn unavailable(message: impl ToString) -> Self {
        Self::new("unavailable", message.to_string())
    }
}

/// A connection that said hello to Morgan's MCP server as `from`.
pub struct Session {
    lines: tokio::io::Lines<tokio::io::BufReader<tokio::net::unix::OwnedReadHalf>>,
    write: tokio::net::unix::OwnedWriteHalf,
    next: u64,
}

impl Session {
    /// Connects, starting the daemon when nobody answers, and opens the MCP session.
    pub async fn open(daemon: &Daemon, from: &str) -> Result<Self, Failure> {
        let connection = daemon
            .connect(ClientKind::Mcp)
            .await
            .map_err(|error| match error {
                ClientError::Refused(message) => Failure::new("unavailable", message),
                ClientError::Unavailable(message) => Failure::unavailable(message),
            })?;
        let mut session = Self {
            lines: connection.read.lines(),
            write: connection.write,
            next: 0,
        };
        let hello = json!({
            "protocolVersion": MCP_VERSION,
            "capabilities": {},
            "clientInfo": {"name": from, "version": morgan_protocol::VERSION}
        });
        session.request("initialize", hello).await?;
        session
            .send(&json!({"jsonrpc": "2.0", "method": "notifications/initialized"}))
            .await?;
        Ok(session)
    }

    /// Calls a tool and reads its JSON answer.
    pub async fn tool(&mut self, name: &str, arguments: Value) -> Result<Value, Failure> {
        let result = self
            .request("tools/call", json!({"name": name, "arguments": arguments}))
            .await?;
        let text = result["content"][0]["text"].as_str().unwrap_or_default();
        if result["isError"] == json!(true) {
            let code = result["structuredContent"]["error"]
                .as_str()
                .unwrap_or("invalid");
            return Err(Failure::new(code, text));
        }
        serde_json::from_str(text).map_err(|error| Failure::new("internal", error.to_string()))
    }

    async fn request(&mut self, method: &str, params: Value) -> Result<Value, Failure> {
        self.next += 1;
        let id = self.next;
        self.send(&json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params}))
            .await?;
        loop {
            let line = self
                .lines
                .next_line()
                .await
                .map_err(Failure::unavailable)?
                .ok_or_else(|| Failure::unavailable("Morgan closed the connection"))?;
            let Ok(answer) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            if answer["id"] != json!(id) {
                continue;
            }
            if let Some(error) = answer.get("error") {
                let message = error["message"].as_str().unwrap_or("MCP error");
                return Err(Failure::new("invalid", message));
            }
            return Ok(answer["result"].clone());
        }
    }

    async fn send(&mut self, message: &Value) -> Result<(), Failure> {
        let mut line = message.to_string();
        line.push('\n');
        self.write
            .write_all(line.as_bytes())
            .await
            .map_err(Failure::unavailable)
    }
}
