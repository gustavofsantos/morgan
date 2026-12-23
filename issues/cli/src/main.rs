//! `mi`, how agents use Morgan Issues.

use std::process::ExitCode;

use clap::Parser;
use morgan_issues_cli::Cli;

fn main() -> ExitCode {
    morgan_issues_cli::run(Cli::parse())
}
