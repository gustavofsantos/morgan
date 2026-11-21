// Hide the console window on Windows release builds; harmless elsewhere.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(any(feature = "gui", all(debug_assertions, feature = "dev-browser")))]
mod app;
#[cfg(all(debug_assertions, feature = "dev-browser"))]
mod dev_server;
mod doc_presence;
mod mcp;
mod mcp_boards;
mod mcp_doc;
mod mcp_knowledge;
mod mcp_settings;
mod mcp_tags;
mod telemetry;

fn main() -> std::process::ExitCode {
    // `morgan mcp` must never create a window, so dispatch before any GUI setup.
    let command = std::env::args().nth(1);
    // Held until exit so the telemetry writer flushes. A no-op without `dev-telemetry`.
    let _telemetry = match command.as_deref() {
        Some("mcp") => Some(telemetry::init(telemetry::Process::Mcp)),
        #[cfg(all(debug_assertions, feature = "dev-browser"))]
        Some("dev-server") => None,
        None => Some(telemetry::init(telemetry::Process::App)),
        Some(_) => None,
    };
    let result = match command.as_deref() {
        Some("mcp") => mcp::run(),
        #[cfg(all(debug_assertions, feature = "dev-browser"))]
        Some("dev-server") => dev_server::run(),
        Some("--version") => {
            println!("morgan {}", morgan_core::VERSION);
            Ok(())
        }
        Some(other) => Err(anyhow::anyhow!(
            "unknown command `{other}`; usage: morgan [mcp|--version]"
        )),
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
    anyhow::bail!(
        "this build has no GUI (built without the `gui` feature); only `morgan mcp` is available"
    )
}
