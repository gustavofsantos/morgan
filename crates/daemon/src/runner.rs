//! Runs the agents: every message for a mailbox wakes its agent, which answers with one call of its
//! command (`claude -p --resume <session>`, or any CLI the person set), in their login shell. Each mailbox runs one call at a time, in the order the
//! messages came; mailboxes run side by side. No process waits between calls.

use std::collections::HashMap;
use std::os::unix::process::ExitStatusExt;
use std::process::{ExitStatus, Stdio};
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;

use morgan_core::{Ctx, Reply, RunInput, parse_reply};
use morgan_protocol::AgentOutput;
use tokio::sync::mpsc;

use crate::{Shared, shell};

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
    let reply = call(&input, &shared.gate_claude).await;
    if let Ok(mut core) = shared.core.lock()
        && let Err(error) = core.finish_run(&ctx, &input, reply)
    {
        eprintln!("a resposta do agente {agent} não foi gravada: {error}");
    }
}

pub(crate) async fn call(input: &RunInput, gate: &std::path::Path) -> Reply {
    // The message can be long: a file keeps it for commands that read one.
    let prompt = match prompt_file(input) {
        Ok(file) => file,
        Err(error) => {
            return failed(
                &input.output,
                &format!("could not write the prompt: {error}"),
            );
        }
    };
    let shell = shell::login_shell();
    let mut command = shell::command(&shell, &input.command);
    command
        .envs(input.env.iter().map(|(name, value)| (name, value)))
        .env("MORGAN_PROMPT_FILE", prompt.path())
        .env("MORGAN_GATE_CLAUDE", gate)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    if let Some(dir) = &input.dir {
        command.current_dir(dir);
    }
    match tokio::time::timeout(timeout(), command.output()).await {
        Ok(Ok(output)) => {
            let mut stderr = shell::quiet(&String::from_utf8_lossy(&output.stderr));
            if let Some(hint) = shell::not_found_hint(output.status.code()) {
                stderr = format!("{stderr}\n{hint}");
            }
            parse_reply(
                &input.output,
                ended(output.status).as_deref(),
                &String::from_utf8_lossy(&output.stdout),
                &stderr,
            )
        }
        Ok(Err(error)) => failed(&input.output, &shell::start_error(&shell, &error)),
        Err(_) => failed(&input.output, "the run took too long and was stopped"),
    }
}

fn prompt_file(input: &RunInput) -> std::io::Result<tempfile::NamedTempFile> {
    let prompt = input
        .env
        .iter()
        .find(|(name, _)| name == "MORGAN_PROMPT")
        .map_or("", |(_, value)| value.as_str());
    let mut file = tempfile::Builder::new()
        .prefix("morgan-prompt-")
        .suffix(".md")
        .tempfile()?;
    std::io::Write::write_all(&mut file, prompt.as_bytes())?;
    Ok(file)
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

fn failed(output: &AgentOutput, why: &str) -> Reply {
    parse_reply(output, Some(""), "", why)
}

/// How long one run may take: `MORGAN_RUN_TIMEOUT_SECS`, 30 minutes by default.
fn timeout() -> Duration {
    std::env::var("MORGAN_RUN_TIMEOUT_SECS")
        .ok()
        .and_then(|secs| secs.parse().ok())
        .map_or(Duration::from_secs(30 * 60), Duration::from_secs)
}
