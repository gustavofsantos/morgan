use std::io::{self, Write as _};
use std::process::ExitCode;

use morgan_issues_client::{Client, data_dir};
use morgan_issues_model::{Command, Reply};

use crate::args::{Area, Cli, DaemonCommand};
use crate::render::render;
use crate::request::command;

/// Runs `mi` and gives its exit status: 0 done, 1 refused or failed.
pub fn run(cli: Cli) -> ExitCode {
    match answer(cli) {
        Ok((text, ok)) => {
            let written = writeln!(io::stdout().lock(), "{text}");
            if ok && written.is_ok() {
                ExitCode::SUCCESS
            } else {
                ExitCode::FAILURE
            }
        }
        Err(message) => {
            // Nothing is left to try when stderr is gone too.
            drop(writeln!(io::stderr().lock(), "✗ {message}"));
            ExitCode::FAILURE
        }
    }
}

fn answer(cli: Cli) -> Result<(String, bool), String> {
    let dir = data_dir().ok_or("no home folder: set MORGAN_ISSUES_HOME")?;
    if matches!(cli.area, Area::Daemon(DaemonCommand::Run)) {
        morgan_issues_daemon::run(&dir, morgan_issues_daemon::IDLE)
            .map_err(|error| error.to_string())?;
        return Ok((String::new(), true));
    }
    let command = command(cli.area)?;
    // Stopping must not start a daemon just to stop it.
    if command == Command::Stop && !morgan_ipc::socket_path(&dir).exists() {
        return Ok(("✓ No daemon is running.".to_owned(), true));
    }
    let program = std::env::current_exe().map_err(|error| error.to_string())?;
    let mut client = Client::connect(&dir, &program).map_err(|error| error.to_string())?;
    let reply = client.send(command).map_err(|error| error.to_string())?;
    let ok = !matches!(reply, Reply::Failed(_));
    let text = if cli.json {
        serde_json::to_string_pretty(&reply).map_err(|error| error.to_string())?
    } else {
        render(&reply)
    };
    Ok((text, ok))
}
