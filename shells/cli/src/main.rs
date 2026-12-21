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

Para programas (as mesmas ferramentas do MCP; --json responde numa linha de JSON):
  morgan send <mailbox> [--key <chave> | --thread <endereço>] [--subject <texto>]
              (--body <texto> | --body-file <arquivo|->) [--once <id>] [--from <nome>]
  morgan mailboxes
  morgan threads <mailbox> [--needs-you] [--key <chave>]
  morgan thread <endereço> | --key <chave> --mailbox <mailbox>
  morgan request park --thread <endereço> --kind <tipo> --target <alvo> [--summary <texto>]
                      (--payload <json> | --payload-file <arquivo|->) [--ttl 24h]
  morgan request list [--state approved] [--kind 'jira.*'] [--thread <endereço>]
  morgan request claim <pedido> [--runner <nome>] [--lease 5m]
  morgan request done <pedido> --result <texto>  |  morgan request fail <pedido> --error <texto>

Saída: 0 feito, 2 uso errado, 3 não existe, 4 o Morgan não respondeu, 5 hash diferente do aprovado.
";

fn main() -> ExitCode {
    let command = std::env::args().nth(1).unwrap_or_default();
    match command.as_str() {
        "mcp" => runtime(mcp()),
        name if morgan_cli::COMMANDS.contains(&name) => for_programs(name),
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

/// A command for programs: one MCP call, printed as `morgan_cli` says.
fn for_programs(name: &str) -> ExitCode {
    let raw: Vec<String> = std::env::args().skip(2).collect();
    let Ok(runtime) = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
    else {
        eprintln!("morgan: não consegui iniciar");
        return ExitCode::FAILURE;
    };
    let printed = runtime.block_on(async {
        let daemon = match daemon_client() {
            Ok(daemon) => daemon,
            Err(message) => {
                let failure = morgan_cli::Failure::new("unavailable", message);
                return morgan_cli::output::failed_for(&failure, raw.iter().any(|a| a == "--json"));
            }
        };
        let reads_stdin = raw
            .iter()
            .any(|a| a == "-" || a.ends_with("-file=-") || a == "--hook");
        let stdin = if reads_stdin {
            read_stdin()
        } else {
            String::new()
        };
        let vars = std::env::vars().collect();
        let mut env = morgan_cli::Env {
            daemon,
            stdin,
            vars,
        };
        morgan_cli::run(name, &raw, &mut env).await
    });
    print!("{}", printed.stdout);
    eprint!("{}", printed.stderr);
    ExitCode::from(printed.code)
}

fn read_stdin() -> String {
    use std::io::Read;
    let mut text = String::new();
    let _ = std::io::stdin().read_to_string(&mut text);
    text
}

fn daemon_client() -> Result<Daemon, String> {
    let program = std::env::current_exe().map_err(|error| error.to_string())?;
    Ok(Daemon {
        paths: paths()?,
        program,
    })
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
    let daemon = daemon_client()?;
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
