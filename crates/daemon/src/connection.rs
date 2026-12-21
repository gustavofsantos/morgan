//! One client connection: the handshake, then commands and events (`app`) or MCP (`mcp`).

use std::io;
use std::sync::Arc;
use std::sync::atomic::Ordering;
use std::time::Duration;

use morgan_core::Ctx;
use morgan_mcp::MorganMcp;
use morgan_protocol::{
    BUILD, ClientKind, Command, ErrorBody, ErrorCode, Hello, Outcome, PROTOCOL_VERSION, Request,
    ServerMessage, VERSION, Welcome,
};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::UnixStream;
use tokio::net::unix::OwnedWriteHalf;
use tokio::sync::{broadcast, mpsc};

use crate::{Shared, is_newer, testing};

const HELLO_DEADLINE: Duration = Duration::from_secs(5);

pub(crate) async fn handle(stream: UnixStream, shared: Arc<Shared>) -> io::Result<()> {
    let (read, mut write) = stream.into_split();
    let mut read = BufReader::new(read);
    let mut line = String::new();
    tokio::time::timeout(HELLO_DEADLINE, read.read_line(&mut line))
        .await
        .map_err(|_| io::Error::new(io::ErrorKind::TimedOut, "sem hello"))??;
    let hello: Hello = serde_json::from_str(&line)
        .map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error))?;
    let welcome = welcome(&hello);
    send(&mut write, &welcome).await?;
    match welcome {
        Welcome::Ok { .. } => {}
        Welcome::Outdated { .. } => {
            shared.outdated.notify_one();
            return Ok(());
        }
        Welcome::Refused { .. } => return Ok(()),
    }
    match hello.client {
        ClientKind::App => app(read, write, shared).await,
        ClientKind::Mcp => {
            let id = shared.next_connection.fetch_add(1, Ordering::SeqCst);
            MorganMcp::new(shared.core.clone(), format!("mcp-{id}"))
                .serve(read, write)
                .await
        }
    }
}

fn welcome(hello: &Hello) -> Welcome {
    let newer_client = hello.protocol > PROTOCOL_VERSION
        || (hello.protocol == PROTOCOL_VERSION && is_newer(&hello.version, BUILD));
    if newer_client {
        Welcome::Outdated {
            version: VERSION.into(),
        }
    } else if hello.protocol < PROTOCOL_VERSION {
        Welcome::Refused {
            message: "Atualize o Morgan".into(),
        }
    } else {
        Welcome::Ok {
            version: VERSION.into(),
        }
    }
}

async fn send(write: &mut OwnedWriteHalf, message: &impl serde::Serialize) -> io::Result<()> {
    let mut line = serde_json::to_vec(message).map_err(io::Error::other)?;
    line.push(b'\n');
    write.write_all(&line).await
}

async fn app(
    read: BufReader<tokio::net::unix::OwnedReadHalf>,
    mut write: OwnedWriteHalf,
    shared: Arc<Shared>,
) -> io::Result<()> {
    let mut events = shared.events.subscribe();
    let mut lines = read.lines();
    // Replies that take time (the agent settings' Test) come back here, so commands keep flowing.
    let (later, mut replies) = mpsc::unbounded_channel::<ServerMessage>();
    loop {
        tokio::select! {
            // `next_line` is cancel-safe: an event arriving mid-line loses nothing.
            line = lines.next_line() => {
                let Some(line) = line? else {
                    return Ok(());
                };
                match parse(&line) {
                    Ok(Request { id, command: Command::TestAgent { agent } }) => {
                        let shared = shared.clone();
                        let later = later.clone();
                        tokio::spawn(async move {
                            let outcome = match testing::test(&shared, agent).await {
                                Ok(test) => Outcome::Ok(serde_json::to_value(test).unwrap_or_default()),
                                Err(error) => Outcome::Error(error.body()),
                            };
                            let _ = later.send(ServerMessage::Reply { id, outcome });
                        });
                    }
                    Ok(request) => send(&mut write, &answer(request, &shared)).await?,
                    Err(failed) => send(&mut write, &failed).await?,
                }
            }
            Some(reply) = replies.recv() => send(&mut write, &reply).await?,
            event = events.recv() => match event {
                Ok(message) => send(&mut write, &message).await?,
                Err(broadcast::error::RecvError::Lagged(_)) => {}
                Err(broadcast::error::RecvError::Closed) => return Ok(()),
            }
        }
    }
}

/// A request, or the reply that says why it is not one.
fn parse(line: &str) -> Result<Request, ServerMessage> {
    serde_json::from_str(line).map_err(|error| {
        let id = serde_json::from_str::<serde_json::Value>(line)
            .ok()
            .and_then(|value| value["id"].as_u64())
            .unwrap_or(0);
        failure(id, ErrorCode::Invalid, error.to_string())
    })
}

fn answer(request: Request, shared: &Shared) -> ServerMessage {
    let Ok(mut core) = shared.core.lock() else {
        return failure(request.id, ErrorCode::Internal, "o Morgan travou".into());
    };
    match core.execute(&Ctx::person(), request.command) {
        Ok(value) => ServerMessage::Reply {
            id: request.id,
            outcome: Outcome::Ok(value),
        },
        Err(error) => ServerMessage::Reply {
            id: request.id,
            outcome: Outcome::Error(error.body()),
        },
    }
}

fn failure(id: u64, code: ErrorCode, message: String) -> ServerMessage {
    ServerMessage::Reply {
        id,
        outcome: Outcome::Error(ErrorBody { code, message }),
    }
}
