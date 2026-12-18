//! Runs the agents: every message for a mailbox wakes its agent, which answers with one call of its
//! command (`claude -p --resume <session>`). Each mailbox runs one call at a time, in the order the
//! messages came; mailboxes run side by side. No process waits between calls.

use std::collections::HashMap;
use std::os::unix::process::ExitStatusExt;
use std::process::{ExitStatus, Stdio};
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;

use morgan_core::{Ctx, Reply, RunInput, parse_reply};
use tokio::sync::mpsc;

use crate::{Shared, shell_path};

/// A message for `agent` in `thread`.
pub(crate) type Wake = (String, String);

/// Wakes that are queued or running; the daemon stays up while any is left.
pub(crate) type Pending = Arc<AtomicUsize>;

/// Hands every wake to its mailbox's queue, starting the queue on its first wake.
pub(crate) async fn run(mut wakes: mpsc::UnboundedReceiver<Wake>, shared: Arc<Shared>) {
    let mut queues: HashMap<String, mpsc::UnboundedSender<String>> = HashMap::new();
    while let Some((agent, thread)) = wakes.recv().await {
        let queue = queues.entry(agent.clone()).or_insert_with(|| {
            let (send, receive) = mpsc::unbounded_channel();
            tokio::spawn(mailbox(agent, receive, shared.clone()));
            send
        });
        let _ = queue.send(thread);
    }
}

async fn mailbox(agent: String, mut threads: mpsc::UnboundedReceiver<String>, shared: Arc<Shared>) {
    while let Some(thread) = threads.recv().await {
        answer(&agent, &thread, &shared).await;
        shared.pending.fetch_sub(1, Ordering::SeqCst);
        shared.touch();
    }
}

/// One run: what is new in the thread goes to the command, and its answer comes back as the
/// agent's message.
async fn answer(agent: &str, thread: &str, shared: &Shared) {
    let ctx = Ctx::person();
    let started = match shared.core.lock() {
        Ok(mut core) => core.start_run(&ctx, agent, thread),
        Err(_) => return,
    };
    let input = match started {
        Ok(Some(input)) => input,
        Ok(None) => return,
        Err(error) => return eprintln!("o agente {agent} não rodou: {error}"),
    };
    let reply = call(&input).await;
    if let Ok(mut core) = shared.core.lock()
        && let Err(error) = core.finish_run(&ctx, &input, reply)
    {
        eprintln!("a resposta do agente {agent} não foi gravada: {error}");
    }
}

async fn call(input: &RunInput) -> Reply {
    let Some((program, args)) = input.argv.split_first() else {
        return failed("the agent has no command");
    };
    let path = shell_path::search_path().await;
    let found = shell_path::find(program, path);
    let mut command = tokio::process::Command::new(found.as_deref().unwrap_or(program.as_ref()));
    command
        .args(args)
        .env("PATH", path)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    if let Some(dir) = &input.dir {
        command.current_dir(dir);
    }
    match tokio::time::timeout(timeout(), command.output()).await {
        Ok(Ok(output)) => parse_reply(
            ended(output.status).as_deref(),
            &String::from_utf8_lossy(&output.stdout),
            &String::from_utf8_lossy(&output.stderr),
        ),
        Ok(Err(error)) => failed(&shell_path::start_error(program, &error)),
        Err(_) => failed("the run took too long and was stopped"),
    }
}

/// How a command that didn't end well ended: its exit code, or the signal that stopped it.
fn ended(status: ExitStatus) -> Option<String> {
    if status.success() {
        return None;
    }
    Some(match (status.code(), status.signal()) {
        (Some(code), _) => format!("exit code {code}"),
        (None, Some(signal)) => format!("stopped by signal {signal}"),
        (None, None) => "it ended badly".to_owned(),
    })
}

fn failed(why: &str) -> Reply {
    parse_reply(Some(""), "", why)
}

/// How long one run may take: `MORGAN_RUN_TIMEOUT_SECS`, 30 minutes by default.
fn timeout() -> Duration {
    std::env::var("MORGAN_RUN_TIMEOUT_SECS")
        .ok()
        .and_then(|secs| secs.parse().ok())
        .map_or(Duration::from_secs(30 * 60), Duration::from_secs)
}
