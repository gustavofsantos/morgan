//! The agent settings' Test: runs the command once, in the login shell, the way a message would, and
//! asks the same shell for its PATH and where it finds the program. Nothing is written.

use std::time::Instant;

use morgan_core::CoreError;
use morgan_protocol::{AgentInit, CommandTest};

use crate::{Shared, runner, shell};

pub(crate) async fn test(shared: &Shared, init: AgentInit) -> Result<CommandTest, CoreError> {
    let input = shared
        .core
        .lock()
        .map_err(|_| CoreError::invalid("o Morgan travou"))?
        .test_run(init)?;
    let started = Instant::now();
    let reply = runner::call(&input, &shared.gate_claude).await;
    let millis = i64::try_from(started.elapsed().as_millis()).unwrap_or(i64::MAX);
    let program = input
        .command
        .split_whitespace()
        .next()
        .unwrap_or_default()
        .to_owned();
    let (path_entries, found) = probe(&program, input.dir.as_deref()).await;
    Ok(CommandTest {
        ok: !reply.failed,
        millis,
        shell: shell::login_shell().to_string_lossy().into_owned(),
        path_entries,
        found,
        answer: (!reply.failed).then(|| reply.text.clone()),
        session: reply.session,
        failure: if reply.failed {
            reply.text
        } else {
            String::new()
        },
        program,
    })
}

/// How many folders the login shell's PATH has, and where it finds `program`.
async fn probe(program: &str, dir: Option<&str>) -> (u32, Option<String>) {
    let shell = shell::login_shell();
    let line = r#"printenv PATH; command -v "$MORGAN_PROGRAM""#;
    let mut command = shell::command(&shell, line);
    command
        .env("MORGAN_PROGRAM", program)
        .stdin(std::process::Stdio::null())
        .kill_on_drop(true);
    if let Some(dir) = dir {
        command.current_dir(dir);
    }
    let Ok(Ok(output)) =
        tokio::time::timeout(std::time::Duration::from_secs(10), command.output()).await
    else {
        return (0, None);
    };
    let printed = String::from_utf8_lossy(&output.stdout);
    let mut lines = printed
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty());
    let path = lines.next().unwrap_or_default();
    let entries = path.split(':').filter(|dir| !dir.is_empty()).count();
    let found = lines
        .next_back()
        .map(str::to_owned)
        .filter(|_| output.status.success());
    (u32::try_from(entries).unwrap_or(u32::MAX), found)
}
