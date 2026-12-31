use std::io::{BufReader, ErrorKind};
use std::os::unix::net::{UnixListener, UnixStream};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::thread;
use std::time::{Duration, Instant};

use serde::Serialize;
use serde::de::DeserializeOwned;

use crate::IpcError;
use crate::frame::{Request, read, write};

const POLL: Duration = Duration::from_millis(10);

/// An answer, and whether the daemon should end after sending it.
pub struct Handled<A> {
    pub answer: A,
    pub stop: bool,
}

#[derive(Default)]
struct State {
    stop: AtomicBool,
    open: AtomicUsize,
}

/// Answers every connection until told to stop, or until nobody has been connected for `idle`
/// while not `busy` with work of its own.
///
/// # Errors
/// When the socket stops working.
pub fn serve<Q, A, H, B>(
    listener: &UnixListener,
    version: u32,
    idle: Duration,
    busy: B,
    handle: H,
) -> Result<(), IpcError>
where
    Q: DeserializeOwned + 'static,
    A: Serialize + 'static,
    H: Fn(Q) -> Handled<A> + Send + Sync + 'static,
    B: Fn() -> bool,
{
    listener.set_nonblocking(true)?;
    let handle = Arc::new(handle);
    let state = Arc::new(State::default());
    let mut quiet_since = Instant::now();
    while !state.stop.load(Ordering::SeqCst) {
        match listener.accept() {
            Ok((stream, _)) => {
                stream.set_nonblocking(false)?;
                state.open.fetch_add(1, Ordering::SeqCst);
                let (handle, state) = (Arc::clone(&handle), Arc::clone(&state));
                thread::spawn(move || {
                    // A broken connection concerns only its client, which sees it closed.
                    drop(talk(stream, version, &state, handle.as_ref()));
                    state.open.fetch_sub(1, Ordering::SeqCst);
                });
            }
            Err(error) if error.kind() == ErrorKind::WouldBlock => {
                if state.open.load(Ordering::SeqCst) > 0 || busy() {
                    quiet_since = Instant::now();
                } else if quiet_since.elapsed() >= idle {
                    break;
                }
                thread::sleep(POLL);
            }
            Err(error) => return Err(error.into()),
        }
    }
    Ok(())
}

fn talk<Q, A>(
    stream: UnixStream,
    version: u32,
    state: &State,
    handle: &dyn Fn(Q) -> Handled<A>,
) -> Result<(), IpcError>
where
    Q: DeserializeOwned,
    A: Serialize,
{
    let mut out = stream.try_clone()?;
    let mut lines = BufReader::new(stream);
    while let Some(request) = read::<Request<Q>>(&mut lines)? {
        match request {
            Request::Hello(_) => write(&mut out, &version)?,
            Request::Retire => {
                state.stop.store(true, Ordering::SeqCst);
                break;
            }
            Request::Call(question) => {
                let handled = handle(question);
                write(&mut out, &handled.answer)?;
                if handled.stop {
                    state.stop.store(true, Ordering::SeqCst);
                    break;
                }
            }
        }
    }
    Ok(())
}
