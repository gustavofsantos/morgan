// Hide the console window on Windows release builds; harmless elsewhere.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod mcp;
#[cfg(feature = "gui")]
mod app;

fn main() -> std::process::ExitCode {
    // `morgan mcp` must never create a window, so dispatch before any GUI setup.
    let result = match std::env::args().nth(1).as_deref() {
        Some("mcp") => mcp::run(),
        Some("--version") => {
            println!("morgan {}", morgan_core::VERSION);
            Ok(())
        }
        Some(other) => Err(anyhow::anyhow!("unknown command `{other}`; usage: morgan [mcp|--version]")),
        None => run_app(),
    };
    match result {
        Ok(()) => std::process::ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("morgan: {error:#}");
            std::process::ExitCode::FAILURE
        }
    }
}

#[cfg(feature = "gui")]
fn run_app() -> anyhow::Result<()> {
    app::run()
}

#[cfg(not(feature = "gui"))]
fn run_app() -> anyhow::Result<()> {
    anyhow::bail!("this build has no GUI (built without the `gui` feature); only `morgan mcp` is available")
}
