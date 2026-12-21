//! The `morgan` commands for programs: each one is a call of a Morgan MCP tool, so a runner that
//! uses the CLI and an agent that uses MCP see the same fields, rules and answers.
//!
//! `morgan daemon` and `morgan mcp` live in `main.rs`; everything else is here, testable without a
//! process of its own.

pub mod args;
pub mod call;
pub mod mail;
pub mod output;
pub mod request;

use morgan_client::Daemon;

pub use args::Args;
pub use call::Failure;
pub use output::Printed;

/// Who the reading commands write as, when `--from` is missing.
pub const CLI_FROM: &str = "morgan-cli";

/// What a command reaches: the daemon, what came on standard input (read only when asked) and the
/// environment it runs in.
pub struct Env {
    pub daemon: Daemon,
    pub stdin: String,
    pub vars: std::collections::HashMap<String, String>,
}

impl Env {
    pub fn var(&self, name: &str) -> Option<String> {
        self.vars.get(name).cloned()
    }
}

/// The commands this module runs; `main` handles the others.
pub const COMMANDS: [&str; 5] = ["send", "mailboxes", "threads", "thread", "request"];

/// Runs `command` with its arguments and says what to print and how to exit.
pub async fn run(command: &str, raw: &[String], env: &mut Env) -> Printed {
    let args = match Args::parse(raw) {
        Ok(args) => args,
        Err(message) => return output::failed(&Failure::new("usage", message), false),
    };
    let json = args.has("json");
    let answer = match command {
        "send" => mail::send(&args, env).await,
        "mailboxes" => mail::mailboxes(&args, env).await,
        "threads" => mail::threads(&args, env).await,
        "thread" => mail::thread(&args, env).await,
        "request" => request::run(&args, env).await,
        other => Err(Failure::new(
            "usage",
            format!("comando desconhecido: {other}"),
        )),
    };
    if args.has("hook") {
        return output::hook(answer);
    }
    match answer {
        Ok(value) => output::done(command, &value, json),
        Err(failure) => output::failed(&failure, json),
    }
}
