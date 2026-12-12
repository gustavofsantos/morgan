//! `morgan`: one binary for the daemon and for MCP clients.
//!
//! - `morgan mcp` — for MCP clients (`claude mcp add morgan -- morgan mcp`). Starts the daemon when
//!   needed and copies stdio to and from it.
//! - `morgan daemon` — the process that owns the database. Clients start it; nobody needs to.

use std::process::ExitCode;

use morgan_client::Daemon;
use morgan_protocol::ClientKind;
use morgan_protocol::paths::RuntimePaths;

const HELP: &str = "morgan — quadros de notas para você e seus agentes

Uso:
  morgan mcp       servidor MCP no stdio (ex.: claude mcp add morgan -- morgan mcp)
  morgan daemon    o processo dono do banco; os clientes o iniciam sozinhos
  morgan --version
";

fn main() -> ExitCode {
    let command = std::env::args().nth(1).unwrap_or_default();
    match command.as_str() {
        "mcp" => runtime(mcp()),
        "daemon" => runtime(daemon()),
        "--version" | "-V" | "version" => {
            println!("morgan {}", morgan_protocol::VERSION);
            ExitCode::SUCCESS
        }
        "" | "--help" | "-h" | "help" => {
            print!("{HELP}");
            ExitCode::SUCCESS
        }
        other => {
            eprint!("Comando desconhecido: {other}\n\n{HELP}");
            ExitCode::from(2)
        }
    }
}

fn runtime(work: impl Future<Output = Result<(), String>>) -> ExitCode {
    let runtime = match tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
    {
        Ok(runtime) => runtime,
        Err(error) => {
            eprintln!("morgan: {error}");
            return ExitCode::FAILURE;
        }
    };
    match runtime.block_on(work) {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("morgan: {error}");
            ExitCode::FAILURE
        }
    }
}

fn paths() -> Result<RuntimePaths, String> {
    RuntimePaths::current().ok_or_else(|| "defina HOME ou MORGAN_HOME".to_owned())
}

async fn daemon() -> Result<(), String> {
    let options = morgan_daemon::Options::new(paths()?);
    let exit = morgan_daemon::run(options)
        .await
        .map_err(|error| error.to_string())?;
    eprintln!("morgan daemon saiu: {exit:?}");
    Ok(())
}

async fn mcp() -> Result<(), String> {
    let program = std::env::current_exe().map_err(|error| error.to_string())?;
    let daemon = Daemon {
        paths: paths()?,
        program,
    };
    let connection = daemon
        .connect(ClientKind::Mcp)
        .await
        .map_err(|error| error.to_string())?;
    let mut from_daemon = connection.read;
    let mut to_daemon = connection.write;
    let mut stdin = tokio::io::stdin();
    let mut stdout = tokio::io::stdout();
    // Either side closing ends the session.
    tokio::select! {
        result = tokio::io::copy(&mut stdin, &mut to_daemon) => result.map(drop),
        result = tokio::io::copy(&mut from_daemon, &mut stdout) => result.map(drop),
    }
    .map_err(|error| error.to_string())
}
