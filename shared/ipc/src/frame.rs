//! One message per line.

use std::io::{BufRead, Write};

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};

use crate::IpcError;

/// What a client may send.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Request<Q> {
    /// The client's protocol version. The daemon answers with its own.
    Hello(u32),
    /// An older daemon is told to leave, so a newer one can start.
    Retire,
    Call(Q),
}

pub(crate) fn write<T: Serialize>(to: &mut impl Write, message: &T) -> Result<(), IpcError> {
    let mut line = serde_json::to_vec(message)?;
    line.push(b'\n');
    to.write_all(&line)?;
    Ok(to.flush()?)
}

/// The next message, or `None` when the other side has gone.
pub(crate) fn read<T: DeserializeOwned>(from: &mut impl BufRead) -> Result<Option<T>, IpcError> {
    let mut line = String::new();
    if from.read_line(&mut line)? == 0 {
        return Ok(None);
    }
    Ok(Some(serde_json::from_str(&line)?))
}
