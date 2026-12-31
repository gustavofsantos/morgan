use std::io::{self, Write as _};
use std::process::ExitCode;

use morgan_issues_client::{Client, data_dir};
use morgan_issues_model::{Command, Reply};

use crate::args::{Area, Cli, DaemonCommand, IssueCommand};
use crate::automation_args::AutomationCommand;
use crate::render::render;
use crate::request::command;
use crate::wait::{Waiting, wait};

/// What to print, and the exit status that goes with it.
pub(crate) struct Answer {
    pub text: String,
    pub status: u8,
}

impl Answer {
    pub(crate) fn done(text: String) -> Self {
        Self { text, status: 0 }
    }
}

/// Runs `mi` and gives its exit status: 0 done, 1 refused or failed, 2 a wait that timed out.
pub fn run(cli: Cli) -> ExitCode {
    match answer(cli) {
        Ok(Answer { text, status }) => {
            let written = writeln!(io::stdout().lock(), "{text}");
            if written.is_ok() {
                ExitCode::from(status)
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

fn answer(cli: Cli) -> Result<Answer, String> {
    let dir = data_dir().ok_or("no home folder: set MORGAN_ISSUES_HOME")?;
    if matches!(cli.area, Area::Daemon(DaemonCommand::Run)) {
        morgan_issues_daemon::run(&dir, morgan_issues_daemon::IDLE)
            .map_err(|error| error.to_string())?;
        return Ok(Answer::done(String::new()));
    }
    if let Area::Issue(IssueCommand::Wait {
        key,
        after,
        timeout,
    }) = cli.area
    {
        return wait(
            &dir,
            Waiting {
                key,
                after,
                timeout,
            },
            cli.json,
        );
    }
    let checking = matches!(cli.area, Area::Automation(AutomationCommand::Check { .. }));
    let command = command(cli.area)?;
    // Stopping must not start a daemon just to stop it.
    if command == Command::Stop && !morgan_ipc::socket_path(&dir).exists() {
        return Ok(Answer::done("✓ No daemon is running.".to_owned()));
    }
    let program = std::env::current_exe().map_err(|error| error.to_string())?;
    let mut client = Client::connect(&dir, &program).map_err(|error| error.to_string())?;
    let reply = client.send(command).map_err(|error| error.to_string())?;
    // A check that finds something fails, so that a script can tell.
    let found = matches!(&reply, Reply::Automation(report) if !report.problems.is_empty());
    let status = u8::from(matches!(reply, Reply::Failed(_)) || checking && found);
    let text = if cli.json {
        serde_json::to_string_pretty(&reply).map_err(|error| error.to_string())?
    } else {
        render(&reply)
    };
    Ok(Answer { text, status })
}
